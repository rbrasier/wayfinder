import {
  agentUnavailableReason,
  aiTaskPerformerOf,
  buildFlowSnapshot,
  domainError,
  err,
  ok,
  verbatimTransformViolations,
  type AiTaskNodeConfig,
  type Flow,
  type FlowSnapshot,
  type FlowVersion,
  type IAuditLogger,
  type IFlowEdgeRepository,
  type IFlowNodeRepository,
  type IFlowRepository,
  type IFlowVersionRepository,
  type IMcpServerRepository,
  type IRemoteAgentRepository,
  type FlowNode,
  type McpNodeConfig,
  type Result,
} from "@wayfinder/domain";

// An imported flow whose skills, MCP tools or agents did not resolve carries them on the
// nodes that wanted them (ADR-049 §4). Publishing such a flow would put a step
// into production with a reference that silently does nothing, so it is refused
// until an author picks a local replacement or removes the step's need for it.
const describeUnresolvedDependencies = (nodes: FlowNode[]): string[] =>
  nodes.flatMap((node) => {
    const unresolved = node.config.unresolvedDependencies;
    if (!Array.isArray(unresolved) || unresolved.length === 0) return [];

    return unresolved.map((dependency) => {
      const reference = dependency as { kind?: string; name?: string; toolName?: string };
      if (reference.kind === "mcp_tool") {
        return `${node.name} needs MCP tool "${reference.toolName}" on server "${reference.name}"`;
      }
      return `${node.name} needs ${reference.kind === "agent" ? "agent" : "skill"} "${reference.name}"`;
    });
  });

export interface PublishFlowVersionInput {
  flowId: string;
  publishedByUserId: string;
  changeSummary?: string | null;
}

// Promotes the flow's open draft (or records a fresh published version) by
// assembling an immutable snapshot of the current live definition. Hooked into
// the `status:"published"` transition on flow.update (ADR-015).
export class PublishFlowVersion {
  constructor(
    private readonly flows: IFlowRepository,
    private readonly flowNodes: IFlowNodeRepository,
    private readonly flowEdges: IFlowEdgeRepository,
    private readonly flowVersions: IFlowVersionRepository,
    private readonly auditLogger: IAuditLogger,
    private readonly mcpServers: IMcpServerRepository,
    private readonly agents: Pick<IRemoteAgentRepository, "findById">,
  ) {}

  async execute(input: PublishFlowVersionInput): Promise<Result<FlowVersion>> {
    const flowResult = await this.flows.findById(input.flowId);
    if (flowResult.error) return flowResult;
    if (!flowResult.data) return err(domainError("NOT_FOUND", "Flow not found."));

    // The one shared-code touchpoint (ADR-033 §3): a guided flow snapshots its
    // live nodes/edges; an extraction flow's schema already lives in the open
    // draft snapshot, so publishing promotes that draft as-is.
    const snapshotResult =
      flowResult.data.flowType === "extraction"
        ? await this.extractionSnapshot(input.flowId)
        : await this.guidedSnapshot(flowResult.data);
    if (snapshotResult.error) return snapshotResult;

    const snapshot = snapshotResult.data;
    const published = await this.flowVersions.createPublished({
      flowId: input.flowId,
      snapshot,
      publishedByUserId: input.publishedByUserId,
      changeSummary: input.changeSummary ?? null,
    });
    if (published.error) return published;

    await this.auditLogger.log({
      actorId: input.publishedByUserId,
      action: "flow.version.published",
      resourceType: "flow",
      resourceId: input.flowId,
      metadata: {
        versionId: published.data.id,
        versionNumber: published.data.versionNumber,
        changeSummary: published.data.changeSummary,
      },
    });

    return ok(published.data);
  }

  private async guidedSnapshot(flow: Flow): Promise<Result<FlowSnapshot>> {
    const [nodesResult, edgesResult] = await Promise.all([
      this.flowNodes.listByFlow(flow.id),
      this.flowEdges.listByFlow(flow.id),
    ]);
    if (nodesResult.error) return nodesResult;
    if (edgesResult.error) return edgesResult;

    const unresolved = describeUnresolvedDependencies(nodesResult.data);
    if (unresolved.length > 0) {
      return err(
        domainError(
          "VALIDATION_FAILED",
          `This flow cannot be published until every imported reference is resolved. Still missing: ${unresolved.join("; ")}.`,
        ),
      );
    }

    const verbatim = await this.describeVerbatimViolations(nodesResult.data);
    if (verbatim.error) return verbatim;
    if (verbatim.data.length > 0) {
      return err(
        domainError(
          "VALIDATION_FAILED",
          `This flow cannot be published because a step would transform results from a verbatim-only connection: ${verbatim.data.join("; ")}.`,
        ),
      );
    }

    const unavailable = await this.describeUnavailableAgents(nodesResult.data);
    if (unavailable.error) return unavailable;
    if (unavailable.data.length > 0) {
      return err(
        domainError(
          "VALIDATION_FAILED",
          `This flow cannot be published because an agent it uses cannot be called: ${unavailable.data.join("; ")}`,
        ),
      );
    }

    return ok(buildFlowSnapshot(flow, nodesResult.data, edgesResult.data));
  }

  // An administrator marks a connection verbatim-only to state that Wayfinder
  // will not transform its results (ADR-053 §5). A step whose response fields
  // cannot return the received bytes contradicts that, so publishing is refused
  // here rather than left to fail at run time in front of an operator.
  private async describeVerbatimViolations(nodes: FlowNode[]): Promise<Result<string[]>> {
    const described: string[] = [];
    for (const node of nodes) {
      if (node.type !== "mcp") continue;
      const config = node.config as unknown as McpNodeConfig;
      if (!config.serverId) continue;

      const violations = verbatimTransformViolations(config.responseFields ?? []);
      if (violations.length === 0) continue;

      const server = await this.mcpServers.findById(config.serverId);
      if (server.error) return server;
      if (!server.data?.verbatimOnly) continue;

      described.push(`${node.name} — ${violations.join("; ")}`);
    }
    return ok(described);
  }

  // Caught here so an author learns before the first run does (ADR-071 §2).
  private async describeUnavailableAgents(nodes: FlowNode[]): Promise<Result<string[]>> {
    const described: string[] = [];
    for (const node of nodes) {
      if (node.type !== "ai_task") continue;
      const performer = aiTaskPerformerOf(node.config as unknown as AiTaskNodeConfig);
      if (performer.kind !== "agent" || !performer.agentId) continue;

      const agent = await this.agents.findById(performer.agentId);
      if (agent.error) return agent;
      const reason = agentUnavailableReason(agent.data);
      if (reason) described.push(`${node.name} — ${reason}`);
    }
    return ok(described);
  }

  private async extractionSnapshot(flowId: string): Promise<Result<FlowSnapshot>> {
    const draft = await this.flowVersions.openDraft(flowId);
    if (draft.error) return draft;
    if (!draft.data) {
      return err(
        domainError(
          "VALIDATION_FAILED",
          "Configure the extraction schema before publishing this flow.",
        ),
      );
    }
    return ok(draft.data.snapshot);
  }
}
