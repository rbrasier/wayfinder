import { describe, expect, it } from "vitest";
import { ok, type CsvTable, type DigitalSignatureRecord, type ICsvWriter } from "@wayfinder/domain";
import { ExportSignatureMetadata, ListSessionSignatures, RevalidateSessionSignatures } from "./session-signatures";
import { passedReport, seed, type SigningContext } from "./__fixtures__/certificate-signing-doubles";

const signedRecord = (overrides: Partial<DigitalSignatureRecord> = {}): DigitalSignatureRecord => ({
  status: "signed",
  method: "certificate",
  certificate: passedReport.certificate!,
  signedAt: "2026-11-08T10:00:00Z",
  timestampTime: "2026-11-08T10:00:01Z",
  level: "PAdES_BASELINE_LTA",
  pdfStoragePath: "generated/session-1/instrument-signed-r1.pdf",
  validation: { badge: "valid", reason: null, checkedAt: "2026-11-08T10:00:02Z" },
  ...overrides,
});

const withSignedDocument = async (context: SigningContext, record = signedRecord()) => {
  await context.approvals.update(context.approvalId, { status: "approved", digitalSignature: record });
  await context.storage.put("generated/session-1/instrument-signed-r1.pdf", Buffer.from("%PDF-signed"), "application/pdf");
  const message = context.messages.rows[0]!;
  message.document = {
    ...message.document!,
    pdf: { storagePath: "generated/session-1/instrument-signed-r1.pdf", sha256: "x", generatedAt: "t", status: "frozen" },
  };
};

const capturingCsv = (): ICsvWriter & { tables: CsvTable[] } => {
  const tables: CsvTable[] = [];
  return {
    tables,
    write: (table) => {
      tables.push(table);
      return ok({ bytes: Buffer.from(table.rows.map((row) => Object.values(row).join(",")).join("\n")) });
    },
  };
};

// What DecideApproval freezes for an approval that filled a signature slot
// without a certificate (ADR-067 §2): no digital signature, just the record.
const decidedWithSlot = async (
  context: SigningContext,
  overrides: { status?: "approved" | "approved_with_edits" | "rejected"; drawn?: boolean; offSystem?: boolean } = {},
) => {
  await context.approvals.update(context.approvalId, {
    status: overrides.status ?? "approved",
    decidedAt: new Date("2026-11-08T11:00:00Z"),
    recordSnapshot: {
      subjectNodeId: "node-draft",
      stepKey: "manager_sign_off",
      "manager_sign_off.approver_name": "Jane Doe",
      "manager_sign_off.decided_at": "2026-11-08T11:00:00.000Z",
      signatureFieldKey: "delegate_signature",
      attestationText: "Approved by Jane Doe",
      ...(overrides.drawn === false ? {} : { drawnSignatureStoragePath: "signatures/manager-1/drawn-1.png" }),
      ...(overrides.offSystem ? { "manager_sign_off.off_system_approved_on": "2026-11-07" } : {}),
    },
  });
};

describe("ListSessionSignatures", () => {
  it("lists each signature with its signer, certificate, time and badge", async () => {
    const context = await seed();
    await withSignedDocument(context);

    const result = await new ListSessionSignatures(context.deps).execute("session-1");

    expect(result.data).toEqual([
      {
        approvalId: context.approvalId,
        stepName: "Manager sign-off",
        status: "signed",
        method: "certificate",
        signedBy: "Jane Doe",
        certificate: passedReport.certificate,
        signedAt: "2026-11-08T10:00:00Z",
        timestampTime: "2026-11-08T10:00:01Z",
        level: "PAdES_BASELINE_LTA",
        validation: { badge: "valid", reason: null, checkedAt: "2026-11-08T10:00:02Z" },
        rejectionReason: null,
        recordedOffSystem: false,
      },
    ]);
  });

  it("includes a refused attempt with its reason, and leaves out approvals that never signed", async () => {
    const context = await seed();
    await context.approvals.update(context.approvalId, {
      digitalSignature: { status: "rejected", method: "certificate", rejection: { reason: "revoked", at: "t" } },
    });

    const result = await new ListSessionSignatures(context.deps).execute("session-1");

    expect(result.data).toHaveLength(1);
    expect(result.data![0]).toMatchObject({ status: "rejected", rejectionReason: "revoked", validation: null });
  });
  it("lists a drawn signature from the frozen approval record", async () => {
    const context = await seed();
    await decidedWithSlot(context);

    const result = await new ListSessionSignatures(context.deps).execute("session-1");

    expect(result.data).toEqual([
      {
        approvalId: context.approvalId,
        stepName: "Manager sign-off",
        status: "signed",
        method: "drawn",
        signedBy: "Jane Doe",
        certificate: null,
        signedAt: "2026-11-08T11:00:00.000Z",
        timestampTime: null,
        level: null,
        validation: null,
        rejectionReason: null,
        recordedOffSystem: false,
      },
    ]);
  });

  // Someone else recorded this decision on the approver's behalf (ADR-055); the
  // panel must not read as though the approver signed in the app.
  it("marks a slot decision that was recorded off system", async () => {
    const context = await seed();
    await decidedWithSlot(context, { drawn: false, offSystem: true });

    const result = await new ListSessionSignatures(context.deps).execute("session-1");

    expect(result.data![0]).toMatchObject({ method: "attestation", recordedOffSystem: true });
  });

  it("marks a certificate signature recorded off system", async () => {
    const context = await seed();
    await withSignedDocument(context, signedRecord({ method: "off_system" }));

    const result = await new ListSessionSignatures(context.deps).execute("session-1");

    expect(result.data![0]).toMatchObject({ method: "off_system", recordedOffSystem: true });
  });

  // Each document card lists only the approvals that signed that document.
  it("lists only the signatures on the given document when a message is named", async () => {
    const context = await seed();
    await decidedWithSlot(context);
    const ownDocument = context.messages.rows[0]!.id;
    const otherStep = await context.messages.create({
      sessionId: "session-1",
      role: "assistant",
      content: "Other",
      stepNodeId: "node-other",
      document: { filename: "other.docx", storagePath: "generated/session-1/other.docx", summary: null, generatedAt: "t" },
    });

    const own = await new ListSessionSignatures(context.deps).execute("session-1", { messageId: ownDocument });
    const other = await new ListSessionSignatures(context.deps).execute("session-1", { messageId: otherStep.data!.id });

    expect(own.data).toHaveLength(1);
    expect(other.data).toEqual([]);
  });

  it("lists nothing for a message from another session", async () => {
    const context = await seed();
    await decidedWithSlot(context);
    const elsewhere = await context.messages.create({
      sessionId: "session-2",
      role: "assistant",
      content: "Elsewhere",
      stepNodeId: "node-draft",
    });

    const result = await new ListSessionSignatures(context.deps).execute("session-1", { messageId: elsewhere.data!.id });

    expect(result.data).toEqual([]);
  });

  it("lists a signature slot filled without a drawing as an attestation, including approved with edits", async () => {
    const context = await seed();
    await decidedWithSlot(context, { status: "approved_with_edits", drawn: false });

    const result = await new ListSessionSignatures(context.deps).execute("session-1");

    expect(result.data).toHaveLength(1);
    expect(result.data![0]).toMatchObject({ method: "attestation", status: "signed", signedBy: "Jane Doe" });
  });

  it("leaves out a slot approval that was not approved", async () => {
    const context = await seed();
    await decidedWithSlot(context, { status: "rejected" });

    const result = await new ListSessionSignatures(context.deps).execute("session-1");

    expect(result.data).toEqual([]);
  });
});

describe("RevalidateSessionSignatures", () => {
  it("re-checks the current signed PDF and records the fresh verdict", async () => {
    const context = await seed();
    await withSignedDocument(context);
    context.engine.report = { ...passedReport, certificate: { ...passedReport.certificate!, notAfter: "2026-01-01T00:00:00Z" } };

    const result = await new RevalidateSessionSignatures(context.deps).execute({ sessionId: "session-1", actorId: "auditor-1" });

    expect(result.error).toBeUndefined();
    const validation = context.approvals.rows.get(context.approvalId)!.digitalSignature!.validation!;
    expect(validation).toMatchObject({ badge: "valid-but-expired", reason: "expired", checkedAt: "2026-11-08T10:00:00.000Z" });
    expect(context.audit.entries.find((entry) => entry.action === "signature.validated")).toMatchObject({
      actorId: "auditor-1",
      resourceId: context.approvalId,
      metadata: { badge: "valid-but-expired", reason: "expired" },
    });
  });

  it("marks a signature unverifiable rather than stale-valid when the engine cannot be reached", async () => {
    const context = await seed();
    await withSignedDocument(context);
    context.engine.validate = async () => ({ error: { code: "INFRA_FAILURE", message: "The signature engine is unreachable." } });

    await new RevalidateSessionSignatures(context.deps).execute({ sessionId: "session-1", actorId: "auditor-1" });

    expect(context.approvals.rows.get(context.approvalId)!.digitalSignature!.validation).toMatchObject({
      badge: "unverifiable",
      reason: "unavailable",
    });
  });

  it("reports a signature missing from the current PDF as modified", async () => {
    const context = await seed();
    await withSignedDocument(context);
    context.engine.report = { ...passedReport, certificate: { ...passedReport.certificate!, sha256: "someone-else" } };

    await new RevalidateSessionSignatures(context.deps).execute({ sessionId: "session-1", actorId: "auditor-1" });

    expect(context.approvals.rows.get(context.approvalId)!.digitalSignature!.validation).toMatchObject({
      badge: "invalid-modified",
      reason: "modified",
    });
  });
  it("leaves drawn signatures alone: only certificates are re-checked", async () => {
    const context = await seed();
    await decidedWithSlot(context);

    const result = await new RevalidateSessionSignatures(context.deps).execute({ sessionId: "session-1", actorId: "auditor-1" });

    expect(result.error).toBeUndefined();
    expect(context.approvals.rows.get(context.approvalId)!.digitalSignature).toBeFalsy();
    expect(context.audit.entries.filter((entry) => entry.action === "signature.validated")).toEqual([]);
  });
});

describe("ExportSignatureMetadata", () => {
  it("writes one row per signature with stable columns, as CSV and as records", async () => {
    const context = await seed();
    await withSignedDocument(context);
    const csv = capturingCsv();

    const result = await new ExportSignatureMetadata(context.deps, csv).execute("session-1");

    expect(csv.tables[0]!.columns.map((column) => column.key)).toEqual([
      "session_id",
      "approval_id",
      "step",
      "status",
      "method",
      "signed_by",
      "certificate_subject",
      "certificate_issuer",
      "certificate_serial",
      "certificate_sha256",
      "certificate_not_after",
      "signed_at",
      "timestamp_time",
      "level",
      "badge",
      "reason",
      "checked_at",
    ]);
    expect(result.data!.records[0]).toMatchObject({
      session_id: "session-1",
      approval_id: context.approvalId,
      signed_by: "Jane Doe",
      certificate_serial: "4096",
      badge: "valid",
    });
    expect(result.data!.csv.length).toBeGreaterThan(0);
  });

  it("exports a drawn signature with its method and empty certificate columns", async () => {
    const context = await seed();
    await decidedWithSlot(context);

    const result = await new ExportSignatureMetadata(context.deps, capturingCsv()).execute("session-1");

    expect(result.data!.records).toEqual([
      expect.objectContaining({
        method: "drawn",
        status: "signed",
        signed_by: "Jane Doe",
        signed_at: "2026-11-08T11:00:00.000Z",
        certificate_subject: "",
        certificate_sha256: "",
        badge: "",
      }),
    ]);
  });
});
