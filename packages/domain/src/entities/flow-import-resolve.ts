import type { FlowExportDependency, ResolvedFlowDependency } from "./flow-export";
import type { McpDataClassification } from "./mcp-server";
import type { AgentClassification } from "./remote-agent";

// The local records a dependency can match, narrowed to what matching needs.
// The caller lists only what is selectable in a flow — active skills, servers and
// agents — so an archived or disabled record never silently satisfies an
// import.
export interface DependencyCandidates {
  skills: { id: string; name: string }[];
  servers: { id: string; label: string; dataClassification: McpDataClassification }[];
  agents: { id: string; label: string; classification: AgentClassification }[];
}

export interface DependencyResolutionOutcome {
  resolved: ResolvedFlowDependency[];
  unresolved: FlowExportDependency[];
  warnings: string[];
}

const describeDependency = (dependency: FlowExportDependency): string => {
  if (dependency.kind === "skill") return `skill "${dependency.name}"`;
  if (dependency.kind === "agent") return `agent "${dependency.name}"`;
  return `MCP tool "${dependency.toolName}" on server "${dependency.name}"`;
};

interface NamedMatch {
  localId: string;
  // Set when using the match sends records outside Wayfinder.
  sendsOut?: string;
}

// Every local record carrying the dependency's name, and what to call them when
// there is more than one.
const matchesFor = (
  dependency: FlowExportDependency,
  candidates: DependencyCandidates,
): { matches: NamedMatch[]; plural: string } => {
  if (dependency.kind === "skill") {
    const skills = candidates.skills.filter((skill) => skill.name === dependency.name);
    return { matches: skills.map((skill) => ({ localId: skill.id })), plural: "skills here are named" };
  }
  if (dependency.kind === "agent") {
    const agents = candidates.agents.filter((agent) => agent.label === dependency.name);
    return {
      matches: agents.map((agent) => ({
        localId: agent.id,
        ...(agent.classification === "external"
          ? { sendsOut: `The agent named "${dependency.name}" is external, and a step now sends it case details.` }
          : {}),
      })),
      plural: "agents here are named",
    };
  }
  const servers = candidates.servers.filter((server) => server.label === dependency.name);
  return {
    matches: servers.map((server) => ({
      localId: server.id,
      ...(server.dataClassification === "external-write"
        ? {
            sendsOut: `The server labelled "${dependency.name}" sends records outside Wayfinder, and ${describeDependency(dependency)} now uses it.`,
          }
        : {}),
    })),
    plural: "MCP servers here are labelled",
  };
};

// Matches each dependency against this deployment by name, and never by the
// exporting deployment's id — that id means nothing here.
//
// A name matching more than one local record resolves to *nothing*. None of the
// name columns carries a unique constraint, so this is a real state rather than a
// contrived one, and picking one (the newest, say) would wire a step to the wrong
// skill, server or agent in a way nobody audits afterwards. The node is flagged
// instead and the author chooses on the canvas (ADR-049 §3).
export const resolveFlowDependencies = (
  dependencies: FlowExportDependency[],
  candidates: DependencyCandidates,
): DependencyResolutionOutcome => {
  const resolved: ResolvedFlowDependency[] = [];
  const unresolved: FlowExportDependency[] = [];
  const warnings: string[] = [];

  for (const dependency of dependencies) {
    const { matches, plural } = matchesFor(dependency, candidates);
    const [match] = matches;

    if (match && matches.length === 1) {
      // The class belongs to this deployment, not the archive, so the importer
      // may not expect a record matched by name to send anything out.
      if (match.sendsOut) warnings.push(match.sendsOut);
      resolved.push({ dependency, localId: match.localId });
      continue;
    }

    if (matches.length > 1) {
      warnings.push(
        `${matches.length} ${plural} "${dependency.name}", so ${describeDependency(dependency)} was left unresolved rather than pointed at the wrong one.`,
      );
    }
    unresolved.push(dependency);
  }

  return { resolved, unresolved, warnings };
};
