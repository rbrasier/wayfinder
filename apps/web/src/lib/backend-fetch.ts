import { API_CONTRACT, CONTRACT_HEADER, readLinkProblem } from "@wayfinder/shared";
import { recordLinkProblem } from "./link-problem-store";

/**
 * `fetch` for this app's own `/api` addresses. It says which contract this tab was
 * built for, so a tab left open across an upgrade is asked to refresh instead of
 * sending requests the server no longer understands (ADR-072 §2).
 */
export const backendFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const headers = new Headers(init?.headers);
  headers.set(CONTRACT_HEADER, String(API_CONTRACT));
  const response = await fetch(input, { ...init, headers });
  recordLinkProblem(readLinkProblem(response.headers));
  return response;
};
