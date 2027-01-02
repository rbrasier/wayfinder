import type { OAuthClientSettings } from "./connection-sign-in";
import type { McpSourceStatus, McpToolSettings } from "./mcp-tool-result";
import type { ToolRecordCitation } from "./tool-citation";

export type McpServerStatus = "active" | "disabled";

// Remote HTTP transports only. `sse` is the legacy default; `streamable-http`
// targets servers exposing the newer MCP streamable-HTTP endpoint, with or
// without sessions. Local/stdio (process-spawning) is out of scope.
export type McpTransport = "sse" | "streamable-http";

// What a server does with data, as classified by an admin (ADR-062 §1).
// `internal` is a self-contained utility (spellcheck, calculation); `public-read`
// reads published records from outside Wayfinder and sends back nothing but the
// query; `external-write` sends Wayfinder's records out. The class
// is a marker, not a gate: every active server is usable in a flow, authors see
// the class when they pick one, and each call's audit row records it.
export type McpDataClassification = "internal" | "public-read" | "external-write";

export const MCP_DATA_CLASSIFICATIONS: readonly McpDataClassification[] = [
  "internal",
  "public-read",
  "external-write",
];

// Public-data sources routinely take 10–30 s per call, so the default sits above
// that; the ceiling bounds how long a queued call can occupy the worker.
export const DEFAULT_MCP_CALL_TIMEOUT_MS = 30_000;
export const MIN_MCP_CALL_TIMEOUT_MS = 1_000;
export const MAX_MCP_CALL_TIMEOUT_MS = 120_000;

// `callTimeoutMs` bounds each request; a paginated call makes one per page, so
// the whole call — every page — is also capped, which is what lets a worker tell
// a slow call from one whose worker died.
export const MAX_MCP_CALL_TOTAL_MS = 600_000;

export const isValidMcpCallTimeout = (timeoutMs: number): boolean =>
  Number.isInteger(timeoutMs) &&
  timeoutMs >= MIN_MCP_CALL_TIMEOUT_MS &&
  timeoutMs <= MAX_MCP_CALL_TIMEOUT_MS;

// An admin-registered remote MCP server. Its credential and custom headers are
// write-only (ADR-062 §8): the entity says only whether they exist, and the
// values are decrypted inside the adapter that opens the connection.
export interface McpServer {
  readonly id: string;
  readonly label: string;
  readonly transport: McpTransport;
  readonly url: string;
  readonly dataClassification: McpDataClassification;
  // Admin governance of Wayfinder's own handling (ADR-053 §5): when `true`,
  // Wayfinder will not transform this connection's tool results — it selects
  // from them or passes them through unchanged. It claims nothing about whether
  // the source itself is correct, which Wayfinder cannot know.
  readonly verbatimOnly: boolean;
  readonly callTimeoutMs: number;
  readonly hasCredential: boolean;
  readonly customHeaderNames: string[];
  // Set when the server signs in with OAuth 2.0 client credentials (issue #361).
  // The client secret, like the bearer token, lives only in the secret store.
  readonly oauth: OAuthClientSettings | null;
  readonly status: McpServerStatus;
  readonly createdByUserId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface NewMcpServer {
  readonly label: string;
  readonly transport?: McpTransport;
  readonly url: string;
  readonly dataClassification?: McpDataClassification;
  readonly verbatimOnly?: boolean;
  readonly callTimeoutMs?: number;
  readonly oauth?: OAuthClientSettings;
  readonly createdByUserId?: string | null;
}

export interface McpServerUpdate {
  readonly label?: string;
  readonly url?: string;
  readonly dataClassification?: McpDataClassification;
  readonly verbatimOnly?: boolean;
  readonly callTimeoutMs?: number;
  // `null` stops the server using OAuth.
  readonly oauth?: OAuthClientSettings | null;
}

// Headers the transport sets itself. Letting an admin override them would break
// the protocol (session id, negotiated version, content negotiation) or the
// request framing, so they are refused rather than silently ignored.
export const RESERVED_MCP_HEADER_NAMES: readonly string[] = [
  "host",
  "content-length",
  "content-type",
  "accept",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
];

// A tool discovered on a server. `inputSchema` is the tool's JSON-schema input;
// `title` is the human-readable name the server gives it, when it gives one.
export interface McpTool {
  readonly name: string;
  readonly title: string | null;
  readonly description: string | null;
  readonly inputSchema: Record<string, unknown> | null;
}

// A cached tool with the admin's per-tool settings (ADR-062 §5). The settings
// survive a refresh for as long as the server keeps listing the tool.
export interface CachedMcpTool extends McpTool, McpToolSettings {
  readonly serverId: string;
  readonly lastSyncedAt: Date;
}

// The human-readable label for a tool wherever a person sees it.
export const mcpToolDisplayTitle = (tool: Pick<McpTool, "name" | "title">): string =>
  tool.title?.trim() ? tool.title.trim() : tool.name;

// A reference to one tool on one server — how a flow node names a tool it may use.
export interface McpToolRef {
  readonly serverId: string;
  readonly toolName: string;
}

// A server plus the tools it currently exposes, for the flow editor.
export interface McpServerWithTools {
  readonly server: McpServer;
  readonly tools: McpTool[];
}

// One tool call made during the conversational tool-loop pre-pass, persisted on
// the turn so a reviewer can reconstruct what a tool told the AI and so later
// turns can re-read it. The members after `calledAt` are absent on rows written
// before ADR-062, which read as one page with no status and no citations.
export interface McpToolCallRecord {
  readonly serverLabel: string;
  readonly toolName: string;
  // JSON-serialised call arguments, capped by the recorder.
  readonly arguments: string;
  // The tool's full output up to the record ceiling; `truncated` marks a cut.
  readonly result: string;
  readonly calledAt: string;
  readonly serverId?: string;
  readonly truncated?: boolean;
  readonly pagesFetched?: number;
  readonly sourceStatus?: McpSourceStatus | null;
  readonly citations?: ToolRecordCitation[];
}
