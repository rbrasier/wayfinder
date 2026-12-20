import { describe, expect, it } from "vitest";
import type { FlowNode, SessionMessage } from "@wayfinder/domain";
import {
  findMilestoneMessage,
  generatesDocument,
  isDocumentStageDone,
  isNextStepOpened,
  startsJobsAfterResponse,
} from "./document-generation-job-stages";

const message = (overrides: Partial<SessionMessage>): SessionMessage =>
  ({
    id: "msg",
    sessionId: "sess-1",
    role: "assistant",
    content: "",
    confidence: null,
    stepNodeId: null,
    document: null,
    documentStatus: null,
    aiPayload: null,
    seq: 0,
    createdAt: new Date("2026-12-20T12:00:00Z"),
    ...overrides,
  }) as SessionMessage;

describe("findMilestoneMessage", () => {
  it("is the completed step's latest assistant message", () => {
    const messages = [
      message({ id: "a", stepNodeId: "node-1" }),
      message({ id: "u", role: "user", stepNodeId: "node-1" }),
      message({ id: "b", stepNodeId: "node-1" }),
      message({ id: "c", stepNodeId: "node-2" }),
    ];

    expect(findMilestoneMessage(messages, "node-1")?.id).toBe("b");
  });

  it("is null when the step has no assistant message", () => {
    expect(findMilestoneMessage([message({ id: "u", role: "user", stepNodeId: "node-1" })], "node-1")).toBeNull();
  });
});

describe("isDocumentStageDone", () => {
  it("is done when a retry finds the document already complete", () => {
    const messages = [message({ id: "m", documentStatus: "complete" })];

    expect(isDocumentStageDone(messages, "m", 2)).toBe(true);
  });

  it("is not done on a retry that finds the document still pending", () => {
    const messages = [message({ id: "m", documentStatus: "pending" })];

    expect(isDocumentStageDone(messages, "m", 2)).toBe(false);
  });

  it("always runs on the first attempt, even over an earlier version's document", () => {
    const messages = [message({ id: "m", documentStatus: "complete" })];

    expect(isDocumentStageDone(messages, "m", 1)).toBe(false);
  });
});

describe("isNextStepOpened", () => {
  it("is opened when a message for the next step follows the milestone", () => {
    const messages = [message({ id: "m", stepNodeId: "node-1" }), message({ id: "o", stepNodeId: "node-2" })];

    expect(isNextStepOpened(messages, "m", "node-2")).toBe(true);
  });

  it("ignores messages for the next step from before the milestone, as a loop back leaves", () => {
    const messages = [message({ id: "old", stepNodeId: "node-2" }), message({ id: "m", stepNodeId: "node-1" })];

    expect(isNextStepOpened(messages, "m", "node-2")).toBe(false);
  });

  it("is opened when there is no next step", () => {
    expect(isNextStepOpened([message({ id: "m" })], "m", null)).toBe(true);
  });
});

describe("startsJobsAfterResponse", () => {
  it("starts the job straight away on a long-running server", () => {
    expect(startsJobsAfterResponse({})).toBe(true);
  });

  it("leaves the job for the tick on Lambda, which freezes once the response is sent", () => {
    expect(startsJobsAfterResponse({ AWS_LAMBDA_FUNCTION_NAME: "wayfinder-web" })).toBe(false);
  });
});

describe("generatesDocument", () => {
  const node = (config: Record<string, unknown>) => ({ id: "node-1", config }) as unknown as FlowNode;

  it("is true for a document step with a template", () => {
    expect(generatesDocument(node({ outputType: "generate_document", documentTemplatePath: "t.docx" }))).toBe(true);
  });

  it("is false for a document step with no template, or any other output", () => {
    expect(generatesDocument(node({ outputType: "generate_document" }))).toBe(false);
    expect(generatesDocument(node({ outputType: "structured", documentTemplatePath: "t.docx" }))).toBe(false);
  });
});
