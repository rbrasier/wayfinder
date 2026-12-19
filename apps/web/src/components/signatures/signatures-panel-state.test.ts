import { describe, expect, it } from "vitest";
import { offersRecheck, signatureChip } from "./signatures-panel-state";

const entry = (overrides: Partial<Parameters<typeof signatureChip>[0]> = {}) => ({
  status: "signed" as const,
  method: "certificate" as const,
  validation: null,
  ...overrides,
});

describe("signatureChip", () => {
  it("shows the validation badge for a checked certificate signature", () => {
    expect(signatureChip(entry({ validation: { badge: "valid", reason: null, checkedAt: "t" } })).label).toBe("Valid");
  });

  // A drawn signature has no certificate to validate, so it must not read as
  // a certificate signing still under way.
  it("reads a drawn signature as signed by drawing, not in progress", () => {
    expect(signatureChip(entry({ method: "drawn" })).label).toBe("Signed — drawn");
  });

  it("reads an attested slot as signed by attestation", () => {
    expect(signatureChip(entry({ method: "attestation" })).label).toBe("Signed — attested");
  });

  it("keeps refused and in-progress certificate attempts as they were", () => {
    expect(signatureChip(entry({ status: "rejected" })).label).toBe("Refused");
    expect(signatureChip(entry({ status: "pending" })).label).toBe("In progress");
  });
});

describe("offersRecheck", () => {
  it("offers a re-check only when a certificate signature is listed", () => {
    expect(offersRecheck([entry({ method: "drawn" }), entry({ method: "attestation" })])).toBe(false);
    expect(offersRecheck([entry({ method: "drawn" }), entry()])).toBe(true);
  });
});
