import { Agent as HttpAgent, request as httpRequest, type IncomingMessage } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import {
  API_CONTRACT,
  CONTRACT_HEADER,
  linkProblemResponse,
  readContract,
  sealVisitorHeaders,
} from "@wayfinder/shared";
import type { UiCallerSigner } from "@wayfinder/shared/ui-caller-token";

export interface ForwarderOptions {
  readonly backendUrl: string;
  // Longest silence tolerated in either direction. There is deliberately no limit
  // on total duration: a chat turn runs for minutes and an event stream for hours.
  readonly idleTimeoutMs: number;
  readonly signCaller: UiCallerSigner;
  readonly forwardsInternalRoutes: boolean;
}

export type Forward = (request: Request) => Promise<Response>;

// Meaningful to one connection only, so never passed on (RFC 9110 §7.6.1).
const CONNECTION_HEADERS = [
  "connection",
  "expect",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

const BODILESS_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);

class BackendSilentError extends Error {}

const withoutConnectionHeaders = (headers: Headers): Headers => {
  const named = (headers.get("connection") ?? "").split(",").map((name) => name.trim().toLowerCase());
  const kept = new Headers(headers);
  for (const name of [...CONNECTION_HEADERS, ...named]) {
    if (/^[a-z0-9-]+$/.test(name)) kept.delete(name);
  }
  return kept;
};

const toResponseHeaders = (backendResponse: IncomingMessage): Headers => {
  const headers = new Headers();
  for (const [name, values] of Object.entries(backendResponse.headersDistinct)) {
    for (const value of values ?? []) headers.append(name, value);
  }
  return withoutConnectionHeaders(headers);
};

const toResponse = (method: string, backendResponse: IncomingMessage): Response => {
  const status = backendResponse.statusCode ?? 502;
  const init = { status, headers: toResponseHeaders(backendResponse) };
  if (method === "HEAD" || BODILESS_STATUSES.has(status)) {
    backendResponse.resume();
    return new Response(null, init);
  }
  return new Response(Readable.toWeb(backendResponse) as unknown as ReadableStream<Uint8Array>, init);
};

const toFailure = (error: unknown): Response =>
  error instanceof BackendSilentError
    ? linkProblemResponse({ kind: "backend-timeout" })
    : linkProblemResponse({ kind: "backend-unavailable" });

// A tab left open across an upgrade runs old code. A request that carries no
// number, such as a download link or a sign-in redirect, is not from such code.
const isFromOutdatedTab = (request: Request): boolean => {
  const contract = readContract(request.headers.get(CONTRACT_HEADER));
  return contract !== null && contract !== API_CONTRACT;
};

// Express matches paths whatever their case, so an exact comparison would not do.
const isInternal = (request: Request): boolean => {
  const { pathname } = new URL(request.url);
  try {
    return /^\/+api\/+internal(\/|$)/i.test(decodeURIComponent(pathname));
  } catch {
    return false;
  }
};

/**
 * Passes a browser's request to the backend and its answer back, streaming both.
 *
 * Built on `node:http` rather than Next's `rewrites()` or `fetch`: rewrites cut a
 * request off after 30 seconds, and `fetch` after 300 silent ones, and `fetch` also
 * decompresses bodies while leaving the header that says they are compressed.
 */
export const createForwarder = (options: ForwarderOptions): Forward => {
  const backend = new URL(options.backendUrl);
  const isSecure = backend.protocol === "https:";
  const send = isSecure ? httpsRequest : httpRequest;
  const agent = isSecure ? new HttpsAgent({ keepAlive: true }) : new HttpAgent({ keepAlive: true });

  const openBackendRequest = async (request: Request): Promise<IncomingMessage> => {
    const { pathname, search } = new URL(request.url);
    const path = `${pathname}${search}`;
    const headers = {
      ...Object.fromEntries(sealVisitorHeaders(withoutConnectionHeaders(request.headers))),
      // Last, so a visitor cannot supply their own.
      ...(await options.signCaller(request.method, path)),
    };

    return new Promise((resolve, reject) => {
      const outgoing = send({
        agent,
        protocol: backend.protocol,
        hostname: backend.hostname.replace(/^\[|\]$/g, ""),
        port: backend.port,
        method: request.method,
        path,
        headers,
        signal: request.signal,
      });
      outgoing.setTimeout(options.idleTimeoutMs, () => outgoing.destroy(new BackendSilentError()));
      outgoing.on("error", reject);
      outgoing.on("response", resolve);

      if (!request.body) {
        outgoing.end();
        return;
      }
      // A failure here also destroys `outgoing`, whose error handler reports it. A
      // backend that answers early, such as 413, closes the upload the same way.
      pipeline(Readable.fromWeb(request.body as unknown as NodeReadableStream), outgoing).catch(reject);
    });
  };

  return async (request) => {
    if (!options.forwardsInternalRoutes && isInternal(request)) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    if (isFromOutdatedTab(request)) return linkProblemResponse({ kind: "browser-outdated" });
    try {
      return toResponse(request.method, await openBackendRequest(request));
    } catch (error) {
      return toFailure(error);
    }
  };
};
