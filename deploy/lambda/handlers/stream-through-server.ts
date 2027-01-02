import { request, type IncomingMessage } from "node:http";
import type { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { APIGatewayProxyEventV2 } from "aws-lambda";

export interface ResponseHead {
  readonly statusCode: number;
  readonly headers: Record<string, string>;
  readonly cookies: string[];
}

const CONNECTION_HEADERS = new Set(["connection", "keep-alive", "transfer-encoding", "set-cookie"]);

const headOf = (response: IncomingMessage): ResponseHead => ({
  statusCode: response.statusCode ?? 502,
  headers: Object.fromEntries(
    Object.entries(response.headersDistinct)
      .filter(([name]) => !CONNECTION_HEADERS.has(name))
      .map(([name, values]) => [name, (values ?? []).join(", ")]),
  ),
  cookies: response.headersDistinct["set-cookie"] ?? [],
});

/**
 * Answers a Function URL event from an HTTP server in the same execution environment,
 * passing the answer on as it is written. serverless-express, which the webhook
 * function uses, collects the whole answer first, so a chat turn would arrive in one
 * block at the end.
 */
export const streamThroughServer = async (
  port: number,
  event: APIGatewayProxyEventV2,
  openResponse: (head: ResponseHead) => Writable,
): Promise<void> => {
  const query = event.rawQueryString ? `?${event.rawQueryString}` : "";
  const cookies = event.cookies ? { cookie: event.cookies.join("; ") } : {};

  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    request({
      host: "127.0.0.1",
      port,
      method: event.requestContext.http.method,
      // Verbatim: the caller's signature covers the address as it was sent.
      path: `${event.rawPath}${query}`,
      headers: { ...event.headers, ...cookies },
    })
      .on("response", resolve)
      .on("error", reject)
      .end(event.body && Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8"));
  });

  await pipeline(response, openResponse(headOf(response)));
};
