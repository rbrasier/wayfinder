import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isMetadataAddress, readCapped } from "../http/fetch-outbound-http-client";

// Well above a stored answer's cap, which JSON escaping and history can inflate.
export const MAX_AGENT_RESPONSE_BYTES = 2 * 1024 * 1024;

export type ResolveHost = (hostname: string) => Promise<string[]>;
export type FetchUrl = (url: string, init?: RequestInit) => Promise<Response>;

export const resolveHostAddresses: ResolveHost = async (hostname) =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

export interface GuardedAgentFetchOptions {
  registeredUrl: string;
  headers: Record<string, string>;
  signal: AbortSignal;
  resolveHost: ResolveHost;
  fetchUrl: FetchUrl;
}

const urlOf = (input: Parameters<typeof fetch>[0]): URL =>
  new URL(input instanceof Request ? input.url : input.toString());

// The `fetch` the A2A client is given (ADR-071 §9). An Agent Card chooses the
// address later requests go to, so every request is held to the origin the admin
// registered, which is also what keeps the sign-in from reaching anyone else.
// Private addresses are allowed: internal agents live there. Throws, because that
// is how a `fetch` reports failure; the client turns it into a Result.
export const buildGuardedAgentFetch =
  (options: GuardedAgentFetchOptions): typeof fetch =>
  async (input, init) => {
    const url = urlOf(input);
    if (url.origin !== new URL(options.registeredUrl).origin) {
      throw new Error(`The agent asked to be called at a different address (${url.origin}), which is not allowed.`);
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(hostname) ? [hostname] : await options.resolveHost(hostname);
    if (addresses.length === 0 || addresses.some(isMetadataAddress)) {
      throw new Error(`${hostname} resolves to a cloud metadata address, or to nothing, so it was not called.`);
    }

    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(options.headers)) headers.set(name, value);
    const response = await options.fetchUrl(url.toString(), {
      ...init,
      headers,
      redirect: "manual",
      signal: options.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      throw new Error("The agent answered with a redirect, which is not followed.");
    }
    const body = await readCapped(response, MAX_AGENT_RESPONSE_BYTES);
    if (body.error) throw new Error(body.error.message);
    return new Response(body.data.length > 0 ? body.data : null, { status: response.status, headers: response.headers });
  };
