import type { DomainError, NodeExecutionOutput } from "@wayfinder/domain";

type DispatchResult = { error: DomainError } | { data: { status: NodeExecutionOutput["status"] } };

// The chat line the dispatch itself posts. A step that finished at once has its
// result applied, and ApplyAutoNodeResult records that outcome, so posting here
// too would show it twice.
export const autoDispatchMessage = (result: DispatchResult, nodeName: string): string | null => {
  if ("error" in result) return `This automated step (${nodeName}) could not be started: ${result.error.message}`;
  if (result.data.status === "completed" || result.data.status === "failed") return null;
  return `Running automated step: ${nodeName}. This step completes on its own — no input is needed.`;
};
