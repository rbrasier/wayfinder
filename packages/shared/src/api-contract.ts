// Written by `pnpm contract:update`; do not edit by hand, except to raise the number
// for a change of meaning that leaves every type the same (ADR-072).
//
// API_CONTRACT rises by one whenever what the UI and backend say to each other
// changes. The two refuse to work together unless their numbers are equal.
export const API_CONTRACT: number = 1;
export const API_FINGERPRINT = "d6609e2d94fdaa0689b1ff95b061a8fdc5f54d9632f5ed60b4be503a1ab9c60a";
