import type { ILanguageModel, INodeExecutor } from "@wayfinder/domain";
import { A2aAgentCards, A2aNodeExecutor } from "../a2a/a2a-client";
import { MockNodeExecutor } from "./mock-node-executor";
import { N8nNodeExecutor } from "./n8n-node-executor";

export * from "./mock-node-executor";
export * from "./n8n-node-executor";

export interface NodeExecutors {
  n8n: INodeExecutor;
  mock: INodeExecutor;
  a2a: INodeExecutor;
}

// Both executors are always available; the node's `config.executor` selects
// which one runs. The real n8n executor needs the shared webhook secret to sign
// its outbound request; without it the mock stands in for the n8n slot too so
// local dev/test never throws (ADR-013 §7).
// The A2A executor never falls back to the mock: an agent step on an install
// with no A2A agents listed fails visibly instead of inventing an agent's answer.
export const createNodeExecutors = (
  mockLanguageModel: ILanguageModel,
  webhookSecret?: string | null,
  a2aCards?: A2aAgentCards,
): NodeExecutors => {
  const mock = new MockNodeExecutor(mockLanguageModel);
  return {
    n8n: webhookSecret ? new N8nNodeExecutor(webhookSecret) : mock,
    mock,
    a2a: new A2aNodeExecutor(a2aCards ?? new A2aAgentCards(null)),
  };
};
