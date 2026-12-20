"use client";

import { useState } from "react";
import { toast } from "sonner";
import { SIGNATURE_FAILURE_MESSAGES } from "@wayfinder/domain";
import { Button } from "@/components/ui/button";
import { trpc } from "@/trpc/client";
import { offersRecheck, signatureChip } from "./signatures-panel-state";

const formatTime = (iso: string | null): string => (iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "—");

// Who signed a session's documents, how (certificate, drawn or attested) and
// when, and whether each certificate signature still validates (PRD §3). Re-checking runs the engine
// against the document as it stands now.
// Scoped to one document: a session can carry several signed documents, and
// each card lists only the signatures on its own.
export function SignaturesPanel({ sessionId, messageId }: { sessionId: string; messageId: string }) {
  const utils = trpc.useUtils();
  const signatures = trpc.signatures.listForSession.useQuery({ sessionId, messageId });
  const revalidate = trpc.signatures.revalidate.useMutation({
    onSuccess: async () => {
      await utils.signatures.listForSession.invalidate({ sessionId });
      toast.success("Signatures re-checked");
    },
    onError: (error) => toast.error(error.message ?? "Could not re-check signatures"),
  });
  const [open, setOpen] = useState(true);

  const entries = signatures.data ?? [];
  if (entries.length === 0) return null;

  return (
    <div className="mt-3 rounded-[10px] border border-[#e7e3db] bg-[#faf9f7] p-3" data-testid="signatures-panel">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#666055]"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
        >
          Signatures ({entries.length})
        </button>
        {offersRecheck(entries) && (
          <Button size="sm" variant="ghost" onClick={() => revalidate.mutate({ sessionId })} disabled={revalidate.isPending}>
            {revalidate.isPending ? "Checking…" : "Re-check"}
          </Button>
        )}
      </div>
      {open && (
        <ul className="mt-2 space-y-2">
          {entries.map((entry) => {
            const chip = signatureChip(entry);
            const reason = entry.validation?.reason ?? entry.rejectionReason;
            return (
              <li
                key={entry.approvalId}
                data-signature-status={entry.status}
                data-signature-badge={entry.validation?.badge ?? ""}
                data-signature-method={entry.method}
                className="rounded-[8px] border border-[#ece8e0] bg-white p-2 text-[12px]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#1c1b19]">{entry.signedBy ?? "Not signed"}</p>
                    <p className="text-[#666055]">
                      {entry.stepName}
                      {entry.recordedOffSystem ? " · recorded off system" : ""}
                    </p>
                  </div>
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${chip.className}`}>
                    {chip.label}
                  </span>
                </div>
                {entry.certificate && (
                  <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-[11px] text-[#666055]">
                    <dt>Signed</dt>
                    <dd>{formatTime(entry.signedAt)}</dd>
                    <dt>Timestamp</dt>
                    <dd>{formatTime(entry.timestampTime)}</dd>
                    <dt>Certificate</dt>
                    <dd className="break-all">{entry.certificate.subject}</dd>
                    <dt>Issuer</dt>
                    <dd className="break-all">{entry.certificate.issuer}</dd>
                    <dt>Level</dt>
                    <dd>{entry.level?.replace("PAdES_BASELINE_", "PAdES B-") ?? "—"}</dd>
                    <dt>Checked</dt>
                    <dd>{formatTime(entry.validation?.checkedAt ?? null)}</dd>
                  </dl>
                )}
                {!entry.certificate && entry.signedAt && (
                  <p className="mt-1 text-[11px] text-[#666055]">Signed {formatTime(entry.signedAt)}</p>
                )}
                {reason && <p className="mt-1 text-[11px] text-[#8a5a1d]">{SIGNATURE_FAILURE_MESSAGES[reason]}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
