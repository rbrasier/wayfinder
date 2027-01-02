import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { Request as ExpressRequest, RequestHandler, Response as ExpressResponse } from "express";
import { restoreVisitorHeaders } from "@wayfinder/shared";

export interface WebHandlerContext {
  readonly params: Promise<Record<string, string>>;
}

// The shape every application route already has: standard Request in, Response out.
export type WebHandler = (request: Request, context: WebHandlerContext) => Response | Promise<Response>;

export interface WebHandlerOptions {
  // Where visitors reach Wayfinder. Routes build redirects from their request's
  // URL, and the address this process was called on is not one a browser can use.
  readonly publicOrigin: string;
  readonly isTrustedCaller: (request: ExpressRequest) => boolean;
  readonly onError: (error: unknown, request: ExpressRequest) => void;
}

const toHeaders = (rawHeaders: readonly string[]): Headers => {
  const headers = new Headers();
  for (let index = 0; index < rawHeaders.length; index += 2) {
    headers.append(rawHeaders[index]!, rawHeaders[index + 1]!);
  }
  return headers;
};

const toWebRequest = (request: ExpressRequest, signal: AbortSignal, options: WebHandlerOptions): Request => {
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const body = hasBody ? (Readable.toWeb(request) as unknown as ReadableStream<Uint8Array>) : null;
  // Joined as text, not resolved: `new URL(path, origin)` lets a path such as
  // `//evil.example/x` replace the origin.
  return new Request(`${options.publicOrigin}${request.originalUrl}`, {
    method: request.method,
    headers: restoreVisitorHeaders(toHeaders(request.rawHeaders), options.isTrustedCaller(request)),
    signal,
    ...(body ? { body, duplex: "half" } : {}),
  } as RequestInit);
};

const sendResponse = async (webResponse: Response, response: ExpressResponse): Promise<void> => {
  response.statusCode = webResponse.status;
  webResponse.headers.forEach((value, name) => {
    if (name !== "set-cookie") response.setHeader(name, value);
  });
  const cookies = webResponse.headers.getSetCookie();
  if (cookies.length > 0) response.setHeader("set-cookie", cookies);

  if (!webResponse.body) {
    response.end();
    return;
  }
  response.flushHeaders();
  await pipeline(Readable.fromWeb(webResponse.body as unknown as NodeReadableStream), response);
};

const readRequest = (
  request: ExpressRequest,
  signal: AbortSignal,
  options: WebHandlerOptions,
): Request | null => {
  try {
    return toWebRequest(request, signal, options);
  } catch {
    // A method, URL or header the standard Request refuses. The caller's fault.
    return null;
  }
};

/** Mounts a route written for the web-standard Request and Response on Express. */
export const toExpressHandler =
  (handler: WebHandler, options: WebHandlerOptions): RequestHandler =>
  async (request, response) => {
    const caller = new AbortController();
    response.on("close", () => {
      if (!response.writableFinished) caller.abort();
    });

    const webRequest = readRequest(request, caller.signal, options);
    if (!webRequest) {
      response.status(400).json({ error: "Bad request" });
      return;
    }

    try {
      const params = Promise.resolve(request.params as Record<string, string>);
      await sendResponse(await handler(webRequest, { params }), response);
    } catch (error) {
      if (caller.signal.aborted) return;
      options.onError(error, request);
      if (response.headersSent) {
        response.destroy();
        return;
      }
      response.status(500).json({ error: "Internal server error" });
    }
  };
