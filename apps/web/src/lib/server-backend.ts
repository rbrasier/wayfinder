import "server-only";
import { createTRPCClient, getUntypedClient, httpBatchStreamLink } from "@trpc/client";
import type { AppRouter } from "@wayfinder/api/trpc/router";
import { pickSessionCookies, readLinkProblem } from "@wayfinder/shared";
import { headers } from "next/headers";
import { cache } from "react";
import superjson from "superjson";
import { backendConnection, type BackendConnection } from "./backend-connection";
import { LinkProblemError } from "./link-problem-error";

export type ServerCaller = ReturnType<AppRouter["createCaller"]>;

type Connection = Pick<BackendConnection, "backendUrl" | "signCaller">;

const unavailable = (): never => {
  throw new LinkProblemError({ kind: "backend-unavailable" });
};

/** The backend, as called by a server component on behalf of whoever sent `cookieHeader`. */
export const createServerBackend = ({ backendUrl, signCaller }: Connection, cookieHeader: string | null) => {
  const cookie = pickSessionCookies(cookieHeader);

  const signedFetch: typeof fetch = async (input, init) => {
    const { pathname, search } = new URL(input instanceof Request ? input.url : input);
    const signed = new Headers(init?.headers);
    const signature = await signCaller(init?.method ?? "GET", `${pathname}${search}`);
    for (const [name, value] of Object.entries(signature)) signed.set(name, value);
    if (cookie) signed.set("cookie", cookie);

    const response = await fetch(input, { ...init, headers: signed, cache: "no-store" }).catch(unavailable);
    const problem = readLinkProblem(response.headers);
    if (problem) throw new LinkProblemError(problem);
    return response;
  };

  const client = createTRPCClient<AppRouter>({
    links: [
      // Streamed, so one slow query does not hold back the rest of its batch.
      httpBatchStreamLink({ url: new URL("/api/trpc", backendUrl), transformer: superjson, fetch: signedFetch }),
    ],
  });

  // tRPC's prefetch helpers expect procedures as nested functions, the shape of an
  // in-process caller. They only ever run queries.
  const untypedClient = getUntypedClient(client);
  const callerAt = (path: readonly string[]): unknown =>
    new Proxy((input: unknown) => untypedClient.query(path.join("."), input), {
      get: (_target, key) => (typeof key === "string" ? callerAt([...path, key]) : undefined),
    });

  return { client, caller: callerAt([]) as ServerCaller };
};

// One per page render, so calls made together travel together.
export const serverBackend = cache(async () =>
  createServerBackend(backendConnection(), (await headers()).get("cookie")),
);
