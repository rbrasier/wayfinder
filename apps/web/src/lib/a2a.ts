import { A2aAgentCards, A2aAgentDirectory, A2aTaskClient, createNodeExecutors } from "@wayfinder/adapters";
import type { A2aConfig, ILanguageModel } from "@wayfinder/domain";

interface A2aEnv {
  A2A_AGENT_CARD_URLS?: string;
  A2A_AUTH_TOKEN?: string;
  N8N_WEBHOOK_SECRET?: string;
}

// Agent steps are a deployment setting: the agents' Agent Card URLs (comma
// separated) and an optional bearer token come from the environment, or agent
// steps are refused.
export const a2aConfigFrom = (env: A2aEnv): A2aConfig | null => {
  const agentCardUrls = (env.A2A_AGENT_CARD_URLS ?? "")
    .split(",")
    .map((url) => url.trim())
    .filter((url) => url.length > 0);
  return agentCardUrls.length ? { agentCardUrls, authToken: env.A2A_AUTH_TOKEN || null } : null;
};

// The auto step's executors, plus the A2A agent directory and task client.
export const buildNodeExecutors = (llm: ILanguageModel, env: A2aEnv) => {
  const cards = new A2aAgentCards(a2aConfigFrom(env));
  return {
    nodeExecutors: createNodeExecutors(llm, env.N8N_WEBHOOK_SECRET, cards),
    agentDirectory: new A2aAgentDirectory(cards),
    a2aTaskClient: new A2aTaskClient(cards),
  };
};
