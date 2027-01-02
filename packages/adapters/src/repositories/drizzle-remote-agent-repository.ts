import {
  domainError,
  err,
  ok,
  type IRemoteAgentRepository,
  type NewRemoteAgent,
  type RemoteAgent,
  type RemoteAgentStatus,
  type RemoteAgentUpdate,
  type Result,
} from "@wayfinder/domain";
import { and, desc, eq, inArray, notExists } from "drizzle-orm";
import type { SettingsEncryptionService } from "../config/settings-encryption";
import type { Database } from "../db/client";
import { admin_agents } from "../db/schema/admin";
import { job_agent_tasks } from "../db/schema/job";
import { oauthColumns, oauthOf, readHeaderNames } from "./connection-sign-in-columns";

export type RemoteAgentRow = typeof admin_agents.$inferSelect;

export const toRemoteAgentEntity = (row: RemoteAgentRow, encryption: SettingsEncryptionService): RemoteAgent => ({
  id: row.id,
  label: row.label,
  cardUrl: row.card_url,
  description: row.description,
  classification: row.classification,
  status: row.status,
  requestTimeoutMs: row.request_timeout_ms,
  hasCredential: row.credential_ciphertext !== null,
  customHeaderNames: readHeaderNames(row.custom_headers_ciphertext, encryption),
  oauth: oauthOf(row),
  createdByUserId: row.created_by_user_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export class DrizzleRemoteAgentRepository implements IRemoteAgentRepository {
  constructor(
    private readonly db: Database,
    private readonly encryption: SettingsEncryptionService,
  ) {}

  async create(input: NewRemoteAgent): Promise<Result<RemoteAgent>> {
    try {
      const [row] = await this.db
        .insert(admin_agents)
        .values({
          label: input.label,
          card_url: input.cardUrl,
          description: input.description ?? null,
          classification: input.classification,
          request_timeout_ms: input.requestTimeoutMs,
          ...oauthColumns(input.oauth),
          created_by_user_id: input.createdByUserId ?? null,
        })
        .returning();
      if (!row) return err(domainError("INFRA_FAILURE", "Insert returned no row."));
      return ok(toRemoteAgentEntity(row, this.encryption));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to create the agent.", cause));
    }
  }

  // Drizzle leaves out columns whose value is undefined, so an absent field in
  // the patch keeps what is stored.
  async update(id: string, patch: RemoteAgentUpdate): Promise<Result<RemoteAgent>> {
    return this.write(id, {
      label: patch.label,
      card_url: patch.cardUrl,
      description: patch.description,
      classification: patch.classification,
      request_timeout_ms: patch.requestTimeoutMs,
      ...oauthColumns(patch.oauth),
    });
  }

  async setStatus(id: string, status: RemoteAgentStatus): Promise<Result<RemoteAgent>> {
    return this.write(id, { status });
  }

  async findById(id: string): Promise<Result<RemoteAgent | null>> {
    try {
      const [row] = await this.db.select().from(admin_agents).where(eq(admin_agents.id, id)).limit(1);
      return ok(row ? toRemoteAgentEntity(row, this.encryption) : null);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to find the agent.", cause));
    }
  }

  async list(input?: { readonly includeDisabled?: boolean }): Promise<Result<RemoteAgent[]>> {
    try {
      const rows = await this.db
        .select()
        .from(admin_agents)
        .where(input?.includeDisabled ? undefined : eq(admin_agents.status, "active"))
        .orderBy(desc(admin_agents.updated_at));
      return ok(rows.map((row) => toRemoteAgentEntity(row, this.encryption)));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to list agents.", cause));
    }
  }

  // The open-task check is part of the statement, so a step starting at the same
  // moment cannot slip between a check and the delete.
  async delete(id: string): Promise<Result<void>> {
    try {
      const openTasks = this.db
        .select({ id: job_agent_tasks.id })
        .from(job_agent_tasks)
        .where(
          and(
            eq(job_agent_tasks.agent_id, id),
            inArray(job_agent_tasks.state, ["queued", "sending", "working", "needs_approval", "needs_reply", "needs_result"]),
          ),
        );
      const [row] = await this.db
        .delete(admin_agents)
        .where(and(eq(admin_agents.id, id), notExists(openTasks)))
        .returning({ id: admin_agents.id });
      if (row) return ok(undefined);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to delete the agent.", cause));
    }
    const existing = await this.findById(id);
    if (existing.error) return existing;
    if (!existing.data) return err(domainError("NOT_FOUND", "Agent not found."));
    return err(domainError("CONFLICT", "A chat is still waiting on this agent. Disable it instead."));
  }

  private async write(
    id: string,
    columns: Partial<typeof admin_agents.$inferInsert>,
  ): Promise<Result<RemoteAgent>> {
    try {
      const [row] = await this.db
        .update(admin_agents)
        .set({ ...columns, updated_at: new Date() })
        .where(eq(admin_agents.id, id))
        .returning();
      if (!row) return err(domainError("NOT_FOUND", "Agent not found."));
      return ok(toRemoteAgentEntity(row, this.encryption));
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to update the agent.", cause));
    }
  }
}
