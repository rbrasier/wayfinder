import {
  agentUnavailableReason,
  ok,
  type IRemoteAgentRepository,
  type RemoteAgent,
  type Result,
} from "@wayfinder/domain";

export interface AgentLookup {
  agents: Pick<IRemoteAgentRepository, "findById">;
  // The a2a_agents switch, for everyone. Role scoping narrows who may author with
  // agents, not whose runs may call one.
  isAgentUseEnabled: () => Promise<Result<boolean>>;
}

export type CallableAgent =
  | { readonly agent: RemoteAgent; readonly unavailable: null }
  // `registered` is the agent that may not be called, when there still is one.
  | { readonly agent: null; readonly unavailable: string; readonly registered: RemoteAgent | null };

const SWITCHED_OFF = "Using agents is switched off by an administrator.";

// The one check that stands before every contact with an agent (ADR-071 §2). A
// switch that cannot be read is an error, not "off": taking it as off would hand
// work an agent is still doing to a person because of a passing database fault.
export const findCallableAgent = async (
  lookup: AgentLookup,
  agentId: string | null,
): Promise<Result<CallableAgent>> => {
  const enabled = await lookup.isAgentUseEnabled();
  if (enabled.error) return enabled;

  const found = agentId ? await lookup.agents.findById(agentId) : ok(null);
  if (found.error) return found;
  const unavailable = enabled.data ? agentUnavailableReason(found.data) : SWITCHED_OFF;
  if (unavailable || !found.data) {
    return ok({ agent: null, unavailable: unavailable ?? "The agent was not found.", registered: found.data });
  }
  return ok({ agent: found.data, unavailable: null });
};
