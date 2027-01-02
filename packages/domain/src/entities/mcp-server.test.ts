import { describe, expect, it } from "vitest";
import {
  DEFAULT_MCP_CALL_TIMEOUT_MS,
  MCP_DATA_CLASSIFICATIONS,
  isValidMcpCallTimeout,
  RESERVED_MCP_HEADER_NAMES,
} from "./mcp-server";

describe("MCP_DATA_CLASSIFICATIONS", () => {
  it("lists every classification once", () => {
    expect(MCP_DATA_CLASSIFICATIONS).toEqual(["internal", "public-read", "external-write"]);
  });
});

describe("isValidMcpCallTimeout", () => {
  it("accepts the default and the bounds", () => {
    expect(isValidMcpCallTimeout(DEFAULT_MCP_CALL_TIMEOUT_MS)).toBe(true);
    expect(isValidMcpCallTimeout(1_000)).toBe(true);
    expect(isValidMcpCallTimeout(120_000)).toBe(true);
  });

  it("rejects values outside the bounds or not whole milliseconds", () => {
    expect(isValidMcpCallTimeout(999)).toBe(false);
    expect(isValidMcpCallTimeout(120_001)).toBe(false);
    expect(isValidMcpCallTimeout(1_500.5)).toBe(false);
  });
});

describe("RESERVED_MCP_HEADER_NAMES", () => {
  it("covers the headers the MCP transport sets itself, in lower case", () => {
    expect(RESERVED_MCP_HEADER_NAMES).toEqual(
      expect.arrayContaining(["host", "accept", "mcp-session-id", "mcp-protocol-version", "last-event-id"]),
    );
    expect(RESERVED_MCP_HEADER_NAMES.every((name) => name === name.toLowerCase())).toBe(true);
  });
});
