// Written by `pnpm contract:update`; do not edit by hand, except to raise the number
// for a change of meaning that leaves every type the same (ADR-072).
//
// API_CONTRACT rises by one whenever what the UI and backend say to each other
// changes. The two refuse to work together unless their numbers are equal.
export const API_CONTRACT: number = 1;
export const API_FINGERPRINT = "9e595c3ef60f4a75ef002fac83a7730a4cf343f65158b6e3f05ea2381ca586a8";
