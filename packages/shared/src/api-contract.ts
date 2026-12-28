// Written by `pnpm contract:update`; do not edit by hand, except to raise the number
// for a change of meaning that leaves every type the same (ADR-072).
//
// API_CONTRACT rises by one whenever what the UI and backend say to each other
// changes. The two refuse to work together unless their numbers are equal.
export const API_CONTRACT: number = 1;
export const API_FINGERPRINT = "15b1100b1526d8b3837a73f1f83421d71406c81caa13f229257c5780c00dc64e";
