// An A2A agent this install may hand a step to, read from the agent's Agent
// Card. `id` is the card's URL as configured (A2A_AGENT_CARD_URLS), which is
// what a step stores. A2A has no standard field declaration, so the step's
// request and response fields are the author's.
export interface AgentSummary {
  id: string;
  displayName: string;
  description: string;
  skills: { id: string; name: string; description?: string | null }[];
}
