// How the Signatures panel reads each entry. Pure so the rules can be
// unit-tested without a DOM, matching `document-card-state.ts`.
import type { SignatureBadge, SignatureValidation } from "@wayfinder/domain";

export interface SignatureChipInput {
  status: "pending" | "signed" | "rejected";
  method: "certificate" | "off_system" | "drawn" | "attestation";
  validation: SignatureValidation | null;
}

export interface SignatureChip {
  label: string;
  className: string;
}

const BADGE_COPY: Record<SignatureBadge, SignatureChip> = {
  valid: { label: "Valid", className: "bg-[#effaf4] text-[#1f6b4d] border-[#bfe0cf]" },
  "valid-but-expired": { label: "Valid — certificate since expired", className: "bg-[#f4f7fb] text-[#2d4f7c] border-[#c9d7ea]" },
  "invalid-modified": { label: "Invalid — document modified", className: "bg-[#fdf0ef] text-[#9b2c22] border-[#efc5c0]" },
  unverifiable: { label: "Unverifiable", className: "bg-[#fff7ea] text-[#8a5a1d] border-[#f1d3a8]" },
};

const SIGNED = "bg-[#effaf4] text-[#1f6b4d] border-[#bfe0cf]";
const WAITING = "bg-[#fff7ea] text-[#8a5a1d] border-[#f1d3a8]";

// A certificate signature's own status (not an approval status), before the
// engine has validated it.
const UNVALIDATED_LABEL: Record<SignatureChipInput["status"], string> = {
  pending: "In progress",
  signed: "In progress",
  rejected: "Refused",
};

// A drawn or attested slot has no certificate for the engine to validate, so
// its chip says how it was signed rather than waiting for a badge that never comes.
export const signatureChip = (entry: SignatureChipInput): SignatureChip => {
  if (entry.validation) return BADGE_COPY[entry.validation.badge];
  if (entry.method === "drawn") return { label: "Signed — drawn", className: SIGNED };
  if (entry.method === "attestation") return { label: "Signed — attested", className: SIGNED };
  return { label: UNVALIDATED_LABEL[entry.status], className: WAITING };
};

// Re-checking runs the signature engine, which only certificates can answer.
export const offersRecheck = (entries: readonly SignatureChipInput[]): boolean =>
  entries.some((entry) => entry.method === "certificate");
