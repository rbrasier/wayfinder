import { describe, expect, it, vi } from "vitest";
import type { Flow, FlowNode, Session } from "@wayfinder/domain";
import { captureStructuredRecord } from "./structured-capture";

const session = { id: "sess-1" } as Session;
const flow = { id: "flow-1", contextDocs: [] } as unknown as Flow;
const node = { id: "node-1" } as FlowNode;

const buildContainer = (executeResult: unknown) => {
  const log = vi.fn().mockResolvedValue(undefined);
  const container = {
    runtimeConfig: { resolveDocumentGenerationBudget: vi.fn().mockResolvedValue(undefined) },
    repos: {},
    useCases: { captureStructuredStepOutput: { execute: vi.fn().mockResolvedValue(executeResult) } },
    services: { errorLogger: { log } },
  } as unknown as Parameters<typeof captureStructuredRecord>[0]["container"];
  return { container, log };
};

const capture = (container: Parameters<typeof captureStructuredRecord>[0]["container"]) =>
  captureStructuredRecord({
    container,
    milestoneId: "message-1",
    session,
    flow,
    messages: [],
    node,
    precomputedFieldValues: {},
  });

describe("captureStructuredRecord", () => {
  it("logs a warning when the record was saved from the turn's values after the extraction failed", async () => {
    const extractionError = { code: "INFRA_FAILURE", message: "model timed out" };
    const { container, log } = buildContainer({ data: { output: {}, extractionError } });

    await capture(container);

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "warn",
        message: expect.stringContaining("model timed out"),
        metadata: expect.objectContaining({ sessionId: "sess-1", nodeId: "node-1", errorCode: "INFRA_FAILURE" }),
      }),
    );
  });

  it("logs nothing when the extraction succeeded", async () => {
    const { container, log } = buildContainer({ data: { output: {}, extractionError: null } });

    await capture(container);

    expect(log).not.toHaveBeenCalled();
  });

  it("logs an error when no record could be saved", async () => {
    const { container, log } = buildContainer({ error: { code: "INFRA_FAILURE", message: "no values" } });

    await capture(container);

    expect(log).toHaveBeenCalledWith(expect.objectContaining({ level: "error" }));
  });
});
