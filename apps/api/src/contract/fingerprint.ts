import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describeTypes } from "./describe-types.js";

export const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));

const apiRoot = join(repositoryRoot, "apps/api");
const routesRoot = join(apiRoot, "src/http/routes");

// Response bodies of the plain routes are not typed, so for those only the address
// is covered, plus the shapes named here (ADR-072 §3).
const PROBE = `
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { SessionEvent } from "@wayfinder/domain";
import type * as shared from "@wayfinder/shared";
import type { z } from "zod";
import type { AppRouter } from "#api/trpc/router";
import type { ChatUiMessage } from "#api/lib/chat/ui-message";

export type ProcedureInputs = inferRouterInputs<AppRouter>;
export type ProcedureOutputs = inferRouterOutputs<AppRouter>;
export type ChatMessage = ChatUiMessage;
export type ChatTurnRequest = z.input<typeof shared.streamTurnRequestSchema>;
export type SessionEvents = SessionEvent;
export type CallerClaims = shared.UiCallerClaims;
export type LinkProblems = shared.LinkProblem;
export type LinkHeaders = [
  typeof shared.UI_CALLER_HEADER,
  typeof shared.CONTRACT_HEADER,
  typeof shared.LINK_PROBLEM_HEADER,
  typeof shared.VISITOR_HEADER_PREFIX,
];
`;

const readCompilerOptions = (): ts.CompilerOptions => {
  const configPath = join(apiRoot, "tsconfig.json");
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
  return ts.parseJsonConfigFileContent(config, ts.sys, apiRoot).options;
};

const METHOD_EXPORT = /export (?:const|async function|function) (GET|POST|PUT|PATCH|DELETE)\b/g;
const METHOD_LIST_EXPORT = /export \{ ([A-Z, ]+) \};/;

const methodsOf = (source: string): string[] => {
  const listed = METHOD_LIST_EXPORT.exec(source)?.[1]?.split(", ") ?? [];
  return [...listed, ...[...source.matchAll(METHOD_EXPORT)].map((match) => match[1]!)].sort();
};

const listRoutes = (): string[] =>
  readdirSync(routesRoot, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith("/route.ts") && !path.startsWith("test/"))
    .map((path) => {
      const methods = methodsOf(readFileSync(join(routesRoot, path), "utf8"));
      if (methods.length === 0) throw new Error(`No HTTP method found in ${relative(repositoryRoot, path)}.`);
      return `/api/${dirname(path)} ${methods.join(",")}`;
    })
    .sort();

export const describeInterface = (): string =>
  JSON.stringify(
    {
      routes: listRoutes(),
      types: describeTypes({
        probePath: join(apiRoot, "src/contract-probe.ts"),
        probeSource: PROBE,
        compilerOptions: readCompilerOptions(),
      }),
    },
    null,
    2,
  );

export const computeFingerprint = (): string => createHash("sha256").update(describeInterface()).digest("hex");
