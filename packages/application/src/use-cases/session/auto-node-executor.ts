import type { AutoNodeConfig, INodeExecutor } from "@wayfinder/domain";

// The node's `config.executor` selects which executor runs: `n8n` dispatches the
// real (async) workflow, `a2a` hands the step to an A2A agent (async, its task
// polled), `mock` completes synchronously for testing.
export interface NodeExecutors {
  n8n: INodeExecutor;
  mock: INodeExecutor;
  a2a?: INodeExecutor;
}

// Why the step cannot be dispatched as configured, or null when it can.
export const autoNodeConfigProblem = (config: AutoNodeConfig, executors: NodeExecutors): string | null => {
  if (config.executor === "mock") return null;
  if (config.executor === "a2a") {
    if (!executors.a2a) return "Agent steps are not available on this install.";
    return config.agentId ? null : "Auto node has no agent selected.";
  }
  return config.webhookUrl ? null : "Auto node has no n8n workflow configured.";
};

export const autoNodeExecutorFor = (config: AutoNodeConfig, executors: NodeExecutors): INodeExecutor => {
  if (config.executor === "mock") return executors.mock;
  if (config.executor === "a2a" && executors.a2a) return executors.a2a;
  return executors.n8n;
};
