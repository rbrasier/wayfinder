import {
  badgeForReport,
  isApproved,
  ok,
  SIGNATURE_FAILURE_MESSAGES,
  type Approval,
  type DigitalSignatureRecord,
  type EngineSignatureReport,
  type ICsvWriter,
  type Result,
  type SignatureFailureReason,
  type SignatureValidation,
  type SignerCertificate,
} from "@wayfinder/domain";
import {
  DRAWN_SIGNATURE_PATH_KEY,
  SIGNATURE_FIELD_KEY,
  STEP_KEY,
  SUBJECT_NODE_ID_KEY,
} from "../approvals/approval-record-keys";
import type { CertificateSigningDeps } from "./certificate-signing-deps";

export interface SessionSignature {
  approvalId: string;
  stepName: string;
  status: DigitalSignatureRecord["status"];
  // `drawn` and `attestation` fill a signature slot without a certificate
  // (ADR-067 §2): they live only in the approval's frozen record.
  method: DigitalSignatureRecord["method"] | "drawn" | "attestation";
  signedBy: string | null;
  certificate: SignerCertificate | null;
  signedAt: string | null;
  timestampTime: string | null;
  level: string | null;
  validation: SignatureValidation | null;
  // Someone else recorded the decision on the approver's behalf (ADR-055), so
  // it must not read as though the approver signed in the app.
  recordedOffSystem: boolean;
  rejectionReason: SignatureFailureReason | null;
}

const commonName = (distinguishedName: string | undefined): string | null =>
  distinguishedName ? (/CN=([^,]+)/.exec(distinguishedName)?.[1]?.trim() ?? null) : null;

const recordString = (record: Record<string, unknown> | null, key: string): string | null => {
  const value = record?.[key];
  return typeof value === "string" && value ? value : null;
};

const signedApprovals = async (deps: CertificateSigningDeps, sessionId: string): Promise<Result<Approval[]>> => {
  const approvals = await deps.approvals.listBySession(sessionId);
  if (approvals.error) return approvals;
  return ok(approvals.data.filter((approval) => approval.digitalSignature));
};

type SignatureEntry = Omit<SessionSignature, "stepName">;

const certificateEntry = (approval: Approval): SignatureEntry => {
  const record = approval.digitalSignature!;
  return {
    approvalId: approval.id,
    status: record.status,
    method: record.method,
    signedBy: commonName(record.certificate?.subject),
    certificate: record.certificate ?? null,
    signedAt: record.signedAt ?? null,
    timestampTime: record.timestampTime ?? null,
    level: record.level ?? null,
    validation: record.validation ?? null,
    rejectionReason: record.rejection?.reason ?? null,
    recordedOffSystem: record.method === "off_system",
  };
};

// A slot signed by drawing or attestation is read back from the record the
// decision froze, so it names who signed and when exactly as the document does.
const slotEntry = (approval: Approval): SignatureEntry | null => {
  const record = approval.recordSnapshot;
  if (!isApproved(approval.status)) return null;
  if (!recordString(record, SIGNATURE_FIELD_KEY)) return null;
  const stepKey = recordString(record, STEP_KEY);
  return {
    approvalId: approval.id,
    status: "signed",
    method: recordString(record, DRAWN_SIGNATURE_PATH_KEY) ? "drawn" : "attestation",
    signedBy: stepKey ? recordString(record, `${stepKey}.approver_name`) : null,
    certificate: null,
    signedAt: stepKey ? recordString(record, `${stepKey}.decided_at`) : null,
    timestampTime: null,
    level: null,
    validation: null,
    rejectionReason: null,
    recordedOffSystem: stepKey ? recordString(record, `${stepKey}.off_system_approved_on`) !== null : false,
  };
};

// The step whose document an approval signed: cached on the record when the
// subject was resolved, or carried by a certificate attempt in flight.
const subjectNodeOf = (approval: Approval): string | null =>
  recordString(approval.recordSnapshot, SUBJECT_NODE_ID_KEY) ?? approval.digitalSignature?.pending?.subjectNodeId ?? null;

export interface ListSessionSignaturesOptions {
  // Narrows the list to the approvals that signed this document. A message from
  // another session, or one that is not a step's document, lists nothing.
  messageId?: string;
}

// Every signature on a session's documents — certificate, drawn or attested —
// and every refused certificate attempt: what the Signatures panel shows (PRD §3).
export class ListSessionSignatures {
  constructor(private readonly deps: CertificateSigningDeps) {}

  async execute(sessionId: string, options: ListSessionSignaturesOptions = {}): Promise<Result<SessionSignature[]>> {
    const approvals = await this.deps.approvals.listBySession(sessionId);
    if (approvals.error) return approvals;
    const subjectNodeId = options.messageId ? await this.documentStep(sessionId, options.messageId) : undefined;
    if (subjectNodeId === null) return ok([]);
    const entries: SessionSignature[] = [];
    for (const approval of approvals.data) {
      if (subjectNodeId && subjectNodeOf(approval) !== subjectNodeId) continue;
      const entry = approval.digitalSignature ? certificateEntry(approval) : slotEntry(approval);
      if (!entry) continue;
      const node = await this.deps.flowNodes.findById(approval.nodeId);
      entries.push({ ...entry, stepName: node.error ? "" : (node.data?.name ?? "") });
    }
    return ok(entries);
  }

  private async documentStep(sessionId: string, messageId: string): Promise<string | null> {
    const message = await this.deps.sessionMessages.findById(messageId);
    if (message.error || !message.data || message.data.sessionId !== sessionId) return null;
    return message.data.stepNodeId;
  }
}

const sameSecond = (first: string | null | undefined, second: string | null | undefined): boolean =>
  Boolean(first && second && first.slice(0, 19) === second.slice(0, 19));

const reportFor = (record: DigitalSignatureRecord, reports: EngineSignatureReport[]): EngineSignatureReport | null =>
  reports.find(
    (report) =>
      report.certificate?.sha256 === record.certificate?.sha256 &&
      (!record.signedAt || sameSecond(report.signingTime, record.signedAt)),
  ) ?? null;

// Re-checks every signature against the document as it stands now (PRD §3).
// A signature missing from the current PDF reads as modified; an engine that
// cannot be reached reads as unverifiable — never as the last good result.
export class RevalidateSessionSignatures {
  constructor(private readonly deps: CertificateSigningDeps) {}

  async execute(input: { sessionId: string; actorId: string }): Promise<Result<void>> {
    const found = await signedApprovals(this.deps, input.sessionId);
    if (found.error) return found;
    const signed = found.data.filter((approval) => approval.digitalSignature?.status === "signed");
    if (signed.length === 0) return ok(undefined);

    const reports = await this.currentReports(input.sessionId);
    const checkedAt = this.deps.now().toISOString();
    for (const approval of signed) {
      const record = approval.digitalSignature!;
      const validation = this.verdict(record, reports, checkedAt);
      await this.deps.approvals.update(approval.id, { digitalSignature: { ...record, validation } });
      await this.deps.auditLogger.log({
        actorId: input.actorId,
        action: "signature.validated",
        resourceType: "approval",
        resourceId: approval.id,
        metadata: { badge: validation.badge, reason: validation.reason },
      });
    }
    return ok(undefined);
  }

  private verdict(record: DigitalSignatureRecord, reports: EngineSignatureReport[] | null, checkedAt: string): SignatureValidation {
    if (!reports) return { badge: "unverifiable", reason: "unavailable", checkedAt };
    const report = reportFor(record, reports);
    if (!report) return { badge: "invalid-modified", reason: "modified", checkedAt };
    return { ...badgeForReport(report, this.deps.now()), checkedAt };
  }

  // Reports for every frozen PDF in the session, or null when any of them
  // could not be checked.
  private async currentReports(sessionId: string): Promise<EngineSignatureReport[] | null> {
    const config = await this.deps.loadSignatureConfig();
    const messages = await this.deps.sessionMessages.listBySession(sessionId);
    if (messages.error) return null;
    const reports: EngineSignatureReport[] = [];
    for (const message of messages.data) {
      const pdf = message.document?.pdf;
      if (pdf?.status !== "frozen" || !pdf.storagePath) continue;
      const bytes = await this.deps.objectStorage.get(pdf.storagePath);
      if (bytes.error) return null;
      const validated = await this.deps.engine.validate(config.signatureEngine, bytes.data);
      if (validated.error) return null;
      reports.push(...validated.data);
    }
    return reports;
  }
}

const EXPORT_COLUMNS = [
  ["session_id", "Session"],
  ["approval_id", "Approval"],
  ["step", "Step"],
  ["status", "Status"],
  ["method", "Method"],
  ["signed_by", "Signed by"],
  ["certificate_subject", "Certificate subject"],
  ["certificate_issuer", "Certificate issuer"],
  ["certificate_serial", "Certificate serial"],
  ["certificate_sha256", "Certificate SHA-256"],
  ["certificate_not_after", "Certificate expires"],
  ["signed_at", "Signed at"],
  ["timestamp_time", "Timestamp"],
  ["level", "Signature level"],
  ["badge", "Validation"],
  ["reason", "Reason"],
  ["checked_at", "Checked at"],
] as const;

export type SignatureMetadataRow = Record<(typeof EXPORT_COLUMNS)[number][0], string>;

// Signature metadata for audit (PRD §3), as CSV through the CSV writer port
// (ADR-054) and as records for a JSON download. Column order is fixed, so two
// exports are comparable line by line.
export class ExportSignatureMetadata {
  constructor(
    private readonly deps: CertificateSigningDeps,
    private readonly csvWriter: ICsvWriter,
  ) {}

  async execute(sessionId: string): Promise<Result<{ csv: Buffer; records: SignatureMetadataRow[] }>> {
    const listed = await new ListSessionSignatures(this.deps).execute(sessionId);
    if (listed.error) return listed;
    const records: SignatureMetadataRow[] = listed.data.map((entry) => ({
      session_id: sessionId,
      approval_id: entry.approvalId,
      step: entry.stepName,
      status: entry.status,
      method: entry.method,
      signed_by: entry.signedBy ?? "",
      certificate_subject: entry.certificate?.subject ?? "",
      certificate_issuer: entry.certificate?.issuer ?? "",
      certificate_serial: entry.certificate?.serialNumber ?? "",
      certificate_sha256: entry.certificate?.sha256 ?? "",
      certificate_not_after: entry.certificate?.notAfter ?? "",
      signed_at: entry.signedAt ?? "",
      timestamp_time: entry.timestampTime ?? "",
      level: entry.level ?? "",
      badge: entry.validation?.badge ?? "",
      reason: entry.validation?.reason
        ? SIGNATURE_FAILURE_MESSAGES[entry.validation.reason]
        : entry.rejectionReason
          ? SIGNATURE_FAILURE_MESSAGES[entry.rejectionReason]
          : "",
      checked_at: entry.validation?.checkedAt ?? "",
    }));
    const written = this.csvWriter.write({
      columns: EXPORT_COLUMNS.map(([key, label]) => ({ key, label })),
      rows: records,
    });
    if (written.error) return written;
    return ok({ csv: written.data.bytes, records });
  }
}
