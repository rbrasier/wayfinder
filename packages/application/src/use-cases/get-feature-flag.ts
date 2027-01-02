import type {
  FeatureFlag,
  IFeatureFlagRepository,
  IFeatureFlagRoleRepository,
  IUserRoleRepository,
  NewFeatureFlag,
  Result,
} from "@wayfinder/domain";
import { ok } from "@wayfinder/domain";

// Flags that are on for a fresh install with no persisted row. Automation flags
// (auto_node, skills, mcp) are deliberately absent — they default off (ADR-041
// §4) until an admin enables them, e.g. from the first-run setup wizard.
// The unattended-automation flags ship on (their migration seeds them on); role
// scoping, not the flag, is what keeps them to Admins and Power Users.
const DEFAULT_ENABLED_FLAGS = new Set([
  "scheduled_node",
  "extraction_flows",
  "event_watch",
  "ai_task_node",
  "email_node",
]);

// Capabilities built after alpha-2 that are still experimental. They default off
// so an upgrade shows a conservative surface until an admin opts in;
// none has a seeded row, so the absence of a row is what keeps them off.
export const EXPERIMENTAL_FEATURE_FLAGS = [
  "flow_memory",
  "flow_test_runs",
  "view_as_user",
  "flow_portability",
  "lookup_sources",
  "a2a_agents",
] as const;

export type ExperimentalFeatureFlag = (typeof EXPERIMENTAL_FEATURE_FLAGS)[number];

const EXPERIMENTAL_FLAG_DESCRIPTIONS: Record<ExperimentalFeatureFlag, string> = {
  flow_memory: "Flow memory: lessons proposed from finished sessions, shown beside the canvas and added to step prompts",
  flow_test_runs: "Test runs: run a draft flow or a single step from the flow editor",
  view_as_user: "Admin 'View as user': simulate another user's session",
  flow_portability: "Flow export, import and duplicate",
  lookup_sources: "External lookup sources for field options (admin settings)",
  a2a_agents: "Agents on AI tasks (A2A): register agents other teams run and give them AI tasks",
};

const experimentalDefault = (key: ExperimentalFeatureFlag): FeatureFlag => ({
  id: `default:${key}`,
  key,
  enabled: false,
  rolloutPct: 100,
  description: EXPERIMENTAL_FLAG_DESCRIPTIONS[key],
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

// Flags surfaced in admin UI even before a row exists. skills and mcp are listed
// (off) so their toggles appear on a fresh install without seeding a row
// (ADR-041 §4); extraction_flows is listed on, matching its migration seed, so
// the setup wizard renders it checked even before migrations have run. A
// persisted row always overrides these defaults.
const DEFAULT_FEATURE_FLAGS: FeatureFlag[] = [
  {
    id: "default:scheduled_node",
    key: "scheduled_node",
    enabled: true,
    rolloutPct: 100,
    description: "Enables scheduled nodes in flow builder and at runtime",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  },
  {
    id: "default:skills",
    key: "skills",
    enabled: false,
    rolloutPct: 100,
    description: "Enables Skills library and per-step skill selection",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  },
  {
    id: "default:mcp",
    key: "mcp",
    enabled: false,
    rolloutPct: 100,
    description: "Enables MCP servers/tools in flow builder and at runtime",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  },
  {
    id: "default:extraction_flows",
    key: "extraction_flows",
    enabled: true,
    rolloutPct: 100,
    description: "Enables the Synthesise Information extraction-flows surface",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  },
  {
    id: "default:event_watch",
    key: "event_watch",
    enabled: true,
    rolloutPct: 100,
    description: "Admin Event Watch: poll external APIs and start flows",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  },
  {
    id: "default:ai_task_node",
    key: "ai_task_node",
    enabled: true,
    rolloutPct: 100,
    description: "AI task step: unattended AI instruction with reviewer fallback",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  },
  {
    id: "default:email_node",
    key: "email_node",
    enabled: true,
    rolloutPct: 100,
    description: "Email step: send results to users, groups and inboxes",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  },
  ...EXPERIMENTAL_FEATURE_FLAGS.map(experimentalDefault),
];

export class GetFeatureFlag {
  constructor(private readonly repo: IFeatureFlagRepository) {}

  execute(key: string): Promise<Result<FeatureFlag | null>> {
    return this.repo.findByKey(key);
  }
}

export class IsFeatureEnabled {
  constructor(private readonly repo: IFeatureFlagRepository) {}

  async execute(key: string): Promise<Result<boolean>> {
    const flag = await this.repo.findByKey(key);
    if (flag.error) return flag;
    return ok(flag.data?.enabled ?? DEFAULT_ENABLED_FLAGS.has(key));
  }
}

export class IsFeatureEnabledForUser {
  constructor(
    private readonly repo: IFeatureFlagRepository,
    private readonly flagRoles: IFeatureFlagRoleRepository,
    private readonly userRoles: IUserRoleRepository,
  ) {}

  async execute(userId: string, key: string, isAdmin: boolean): Promise<Result<boolean>> {
    const flag = await this.repo.findByKey(key);
    if (flag.error) return flag;

    const enabled = flag.data?.enabled ?? DEFAULT_ENABLED_FLAGS.has(key);
    if (!enabled) return ok(false);

    const allowlist = await this.flagRoles.listRoleIdsForFlag(key);
    if (allowlist.error) return allowlist;
    if (allowlist.data.length === 0) return ok(true);
    if (isAdmin) return ok(true);

    const userRoleResult = await this.userRoles.listRolesForUser(userId);
    if (userRoleResult.error) return userRoleResult;

    const allowed = new Set(allowlist.data);
    return ok(userRoleResult.data.some((role) => allowed.has(role.id)));
  }
}

export class SetFeatureFlagRoles {
  constructor(
    private readonly repo: IFeatureFlagRepository,
    private readonly flagRoles: IFeatureFlagRoleRepository,
  ) {}

  // Upsert the flag row first so `enabled` is explicit (ADR-022), then replace the
  // allowlist. An empty array clears scoping (⇒ available to everyone).
  async execute(key: string, roleIds: string[]): Promise<Result<void>> {
    const existing = await this.repo.findByKey(key);
    if (existing.error) return existing;

    const enabled = existing.data?.enabled ?? DEFAULT_ENABLED_FLAGS.has(key);
    const upserted = await this.repo.upsert({
      key,
      enabled,
      rolloutPct: existing.data?.rolloutPct ?? 100,
      description: existing.data?.description ?? null,
    });
    if (upserted.error) return upserted;

    return this.flagRoles.replaceRolesForFlag(key, roleIds);
  }
}

export class UpsertFeatureFlag {
  constructor(private readonly repo: IFeatureFlagRepository) {}

  execute(flag: NewFeatureFlag): Promise<Result<FeatureFlag>> {
    return this.repo.upsert(flag);
  }
}

export class ListFeatureFlags {
  constructor(private readonly repo: IFeatureFlagRepository) {}

  async execute(): Promise<Result<FeatureFlag[]>> {
    const flags = await this.repo.list();
    if (flags.error) return flags;

    const persistedKeys = new Set(flags.data.map((flag) => flag.key));
    const defaults = DEFAULT_FEATURE_FLAGS.filter((flag) => !persistedKeys.has(flag.key));
    return ok([...flags.data, ...defaults].sort((a, b) => a.key.localeCompare(b.key)));
  }
}
