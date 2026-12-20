import type { ProviderName } from "../ports/language-model";
import { DEFAULT_SESSION_POLICY, type SessionPolicy } from "./session-policy";
import { SIGNATURE_CONFIG_SETTING_KEY } from "./signature-config";
import { createDefaultOidcSettings, isOidcUsable, type OidcSettings } from "./oidc-sign-in";

export type AiPurpose = "chat" | "documentGeneration" | "branching";

export interface BedrockCredentials {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface AiConfig {
  provider: ProviderName;
  apiKeys: {
    anthropic: string | null;
    openai: string | null;
    mistral: string | null;
    bedrock: BedrockCredentials | null;
  };
  models: Record<AiPurpose, string>;
}

export interface StorageConfig {
  endpoint: string;
  port: number;
  useSSL: boolean;
  accessKey: string;
  secretKey: string;
  bucket: string;
  // Empty for MinIO and most S3-compatible servers, which ignore it. Amazon S3
  // signs with the bucket's region: leaving it blank makes the client spend a
  // GetBucketLocation round trip per bucket to discover it, which fails outright
  // when the credentials are not granted s3:GetBucketLocation.
  region: string;
  // Path-style addressing (`host/bucket/key`) is what MinIO serves. Amazon S3
  // deprecated it in favour of virtual-hosted style (`bucket.host/key`), which
  // newer buckets require, so real S3 deployments need this off.
  pathStyle: boolean;
}

// Whether object storage has enough to attempt a connection. Drives the setup
// wizard's per-step "configured" state (ADR-041 §2); "complete" additionally
// requires the live Test to pass.
export const isStorageConfigured = (config: StorageConfig): boolean =>
  config.endpoint.length > 0 &&
  config.accessKey.length > 0 &&
  config.secretKey.length > 0 &&
  config.bucket.length > 0 &&
  // Virtual-hosted addressing means Amazon S3, which cannot sign a request
  // without knowing the bucket's region.
  (config.pathStyle || config.region.length > 0);

// Whether the selected AI provider has the credential it needs.
export const isAiConfigured = (config: AiConfig): boolean => {
  switch (config.provider) {
    case "bedrock": {
      const bedrock = config.apiKeys.bedrock;
      return (
        bedrock !== null &&
        bedrock.region.length > 0 &&
        bedrock.accessKeyId.length > 0 &&
        bedrock.secretAccessKey.length > 0
      );
    }
    case "anthropic":
      return (config.apiKeys.anthropic ?? "").length > 0;
    case "openai":
      return (config.apiKeys.openai ?? "").length > 0;
    case "mistral":
      return (config.apiKeys.mistral ?? "").length > 0;
    default:
      return false;
  }
};

export interface SessionUploadConfig {
  maxFileSizeBytes: number;
  totalBudgetChars: number;
}

// Admin-controlled intake + governance limits for extraction batch runs
// (ADR-033, extraction-flows-2 §2). Stored as one system_settings row so an
// operator can tune ingestion caps and the per-run spend ceiling without a
// redeploy — mirroring SessionUploadConfig.
export interface ExtractionConfig {
  // Hard caps on a single run's ingestion (the zip-bomb / oversize guards).
  maxFilesPerRun: number;
  maxArchiveEntries: number;
  maxArchiveEntryBytes: number;
  maxArchiveTotalBytes: number;
  // Per-run spend ceiling in USD, checked worker-side before each claim; 0
  // disables it (ADR-033 §9).
  perRunCostCeilingUsd: number;
  // Size limits that were hardcoded until issue #335; each defaults to the old
  // constant so behaviour is unchanged until an admin edits it.
  sampleMaxDocuments: number;
  maxAnalyseDocuments: number;
  summaryRecordCap: number;
  // Flow context material injected into every extraction prompt, in tokens.
  contextBudgetTokens: number;
  // Ceiling on one extraction call's prompt; a larger document is read in parts.
  maxPromptTokens: number;
}

// The concrete numbers an extraction call consumes. The window is carried
// separately from the admin ceiling because the reply has to fit inside the
// window too, and only the caller knows how large the reply will be.
export interface ExtractionPromptBudget {
  contextBudgetChars: number;
  maxPromptTokens: number;
  contextWindowTokens: number;
}

// How the document-generation context budget is expressed: a fixed token cap,
// or a percentage of the configured model's context window.
export type DocumentGenerationContextBudgetMode = "tokens" | "model_percent";

// Admin-controlled safety limits for document generation (the v1.49.0 budgeting
// and batching, made configurable). Stored as one system_settings row.
export interface DocumentGenerationConfig {
  contextBudgetMode: DocumentGenerationContextBudgetMode;
  // Used when contextBudgetMode === "tokens".
  contextBudgetTokens: number;
  // Used when contextBudgetMode === "model_percent": share of the model's
  // context window allotted to reference documents (1–100).
  contextBudgetPercent: number;
  // Template fields gathered per model call.
  fieldBatchSize: number;
  // Pre-flight ceiling: a batch whose prompt would exceed this fails with a
  // clear message instead of letting the provider throw.
  maxPromptTokens: number;
}

// The concrete numbers the generation use-case consumes, after resolving the
// budget mode against the configured model's context window.
export interface ResolvedDocumentGenerationBudget {
  contextBudgetChars: number;
  fieldBatchSize: number;
  maxPromptTokens: number;
}

export type EmailProvider = "smtp" | "m365";

export interface EmailConfig {
  // Which transport admins configured. "smtp" uses host/port/username/password;
  // "m365" uses the Microsoft 365 app registration (client-credentials OAuth2)
  // to send via Exchange Online. Defaults to "smtp" for configs saved before
  // the provider field existed.
  provider: EmailProvider;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  fromAddress: string;
  fromName: string | null;
  // Microsoft 365 (provider === "m365"). `username` doubles as the sender
  // mailbox (UPN) when set, otherwise `fromAddress` is used.
  m365TenantId: string;
  m365ClientId: string;
  m365ClientSecret: string;
}

export const createDefaultEmailConfig = (): EmailConfig => ({
  provider: "smtp",
  host: "",
  // The submission port. 465 is implicit TLS and 25 is relay-only, so neither is
  // a sensible starting point for an operator filling this in.
  port: 587,
  secure: false,
  username: "",
  password: "",
  fromAddress: "",
  fromName: null,
  m365TenantId: "",
  m365ClientId: "",
  m365ClientSecret: "",
});

// Admin-controlled per-trigger notification toggles. Step-complete is governed
// per-node in flow config, so it is intentionally absent here.
export interface NotificationPreferences {
  sessionComplete: boolean;
  flowShared: boolean;
}

export interface N8nConfig {
  baseUrl: string;
  apiKey: string;
}

// The A2A agents agent steps may call (executor "a2a"). Deployment settings,
// read from the environment: A2A_AGENT_CARD_URLS lists the agents' Agent Card
// URLs, and A2A_AUTH_TOKEN, when set, is sent as a bearer token to those agents
// (and only to them: an agent's endpoint must share its card's origin).
export interface A2aConfig {
  agentCardUrls: string[];
  authToken: string | null;
}

export const isA2aConfigured = (config: A2aConfig | null | undefined): config is A2aConfig =>
  !!config && config.agentCardUrls.length > 0;

// Default wait for an agent step whose author set no limit.
export const DEFAULT_A2A_DEADLINE_SECONDS = 900;

// n8n is only reachable with both a base URL and an API key.
export const isN8nConfigured = (config: N8nConfig): boolean =>
  config.baseUrl.length > 0 && config.apiKey.length > 0;

// Whether outbound mail has enough to send: SMTP needs a host + sender; the
// Microsoft 365 transport needs its app registration + sender.
export const isEmailConfigured = (config: EmailConfig): boolean => {
  if (config.fromAddress.length === 0) return false;
  if (config.provider === "m365") {
    return (
      config.m365TenantId.length > 0 &&
      config.m365ClientId.length > 0 &&
      config.m365ClientSecret.length > 0
    );
  }
  return config.host.length > 0;
};

export interface EmbeddingsConfig {
  // "local" | "openai" | "mistral" | "bedrock" — a plain string here so the domain entity stays
  // free of the shared enum; validated at the config-store boundary.
  provider: string;
  model: string;
}

// Which sign-in methods the application accepts, plus the Entra ID app
// registration credentials. Stored as a JSON row in admin_system_settings and
// resolved at runtime so an admin can change auth without a redeploy.
export interface EntraCredentials {
  tenantId: string;
  clientId: string;
  clientSecret: string;
}

// Named distinctly from the adapters' PkiConfig, which additionally carries the
// trusted-proxy list; this one holds only what the database is allowed to own.
export interface PkiSessionConfig {
  sessionTtlHours: number;
}

export interface AuthConfig {
  emailPasswordEnabled: boolean;
  entraEnabled: boolean;
  entra: EntraCredentials;
  // The operator switch only. The trust anchor — which proxy IPs may assert
  // x-ssl-client-* headers — stays in the environment, because an admin who
  // could edit it could add a host they control and impersonate anyone
  // (ADR-042 §1).
  pkiEnabled: boolean;
  pki: PkiSessionConfig;
  oidcEnabled: boolean;
  oidc: OidcSettings;
  // Idle/absolute timeouts and the concurrency limit (ADR-035). Rides the auth
  // config so it shares one settings row, one cache entry and one invalidation.
  sessionPolicy: SessionPolicy;
}

export const DEFAULT_PKI_SESSION_TTL_HOURS = 8;

export const createDefaultAuthConfig = (): AuthConfig => ({
  emailPasswordEnabled: true,
  entraEnabled: false,
  entra: { tenantId: "", clientId: "", clientSecret: "" },
  pkiEnabled: false,
  pki: { sessionTtlHours: DEFAULT_PKI_SESSION_TTL_HOURS },
  oidcEnabled: false,
  oidc: createDefaultOidcSettings(),
  sessionPolicy: { ...DEFAULT_SESSION_POLICY },
});

export const isEntraConfigured = (entra: EntraCredentials): boolean =>
  entra.tenantId.length > 0 && entra.clientId.length > 0 && entra.clientSecret.length > 0;

// PKI needs both halves: the database switch and the environment precondition.
// Fail-closed — an enabled PKI with no trusted-proxy list cannot authenticate
// anyone, so it is not a usable method.
export const isPkiUsable = (config: AuthConfig, envHasTrustedProxies: boolean): boolean =>
  config.pkiEnabled && envHasTrustedProxies;

// Whether a user can reset their own password from the sign-in screen. Both
// halves are required: without a transport the emailed link can never arrive,
// and without password sign-in the restored credential could not be used. An
// install missing either must not show the entry point at all, rather than
// accept an address and silently do nothing (the reset endpoint itself is only
// mounted when a sender is wired, so the two stay in step).
export const isSelfServicePasswordResetAvailable = (
  config: Pick<AuthConfig, "emailPasswordEnabled">,
  emailConfigured: boolean,
): boolean => config.emailPasswordEnabled && emailConfigured;

// What the deployment environment contributes to sign-in, outside AuthConfig.
export interface SignInEnvironment {
  readonly pkiTrustedProxies: boolean;
  // OIDC_ALLOWED_ISSUERS; null when the deployment does not restrict the issuer.
  readonly oidcAllowedIssuers: readonly string[] | null;
}

// Guards the lockout invariant: an admin must never disable every method.
// The environment is required rather than defaulted on purpose — a caller
// that forgets it should be a compile error, because that caller is precisely
// the lockout bug this guard prevents (ADR-042 §4).
export const isAtLeastOneMethodEnabled = (
  config: AuthConfig,
  environment: SignInEnvironment,
): boolean =>
  config.emailPasswordEnabled ||
  config.entraEnabled ||
  isOidcUsable(config, environment.oidcAllowedIssuers) ||
  isPkiUsable(config, environment.pkiTrustedProxies);

// Where the approver directory gets the Microsoft Entra app registration it
// queries Graph with. Most tenants issue one registration and use it for
// everything, so inheriting is the common case; a tenant that issues separate
// registrations picks "own" and supplies its own.
export type DirectoryCredentialSource = "email" | "auth" | "own";

// Approver resolution against Microsoft Entra (ADR-018), as runtime DB state
// rather than boot-time environment. Stored as a JSON row in
// admin_system_settings so an admin can point the directory at a different app
// registration without a redeploy.
//
// The Graph base URL and token authority are deliberately absent: unlike a
// credential, a target host decides *where* a client secret is sent, so it stays
// in the environment where an admin cannot repoint it (the same split ADR-042
// draws for PKI_TRUSTED_PROXY_IPS).
export interface DirectoryConfig {
  enabled: boolean;
  credentialSource: DirectoryCredentialSource;
  // Used when credentialSource is "own"; blank otherwise.
  entra: EntraCredentials;
}

export const createDefaultDirectoryConfig = (): DirectoryConfig => ({
  enabled: false,
  credentialSource: "email",
  entra: { tenantId: "", clientId: "", clientSecret: "" },
});

// The single answer to "which credentials is the directory actually using".
// Returns null for both "switched off" and "chosen source is incomplete", so a
// caller cannot mistake a half-configured directory for a live one — resolution
// then degrades to the HR upload and manual pick (ADR-018).
//
// The chosen source is never silently swapped for another that happens to be
// filled in: an admin who points the directory at one app registration must not
// have it query a different tenant behind their back.
export const resolveDirectoryCredentials = (
  config: DirectoryConfig,
  sources: { email: EntraCredentials; auth: EntraCredentials },
): EntraCredentials | null => {
  if (!config.enabled) return null;
  const chosen = config.credentialSource === "own" ? config.entra : sources[config.credentialSource];
  return isEntraConfigured(chosen) ? chosen : null;
};

// Master switch for usage-limit enforcement (ADR-031). Stored as one JSON row in
// admin_system_settings. Fresh installs default to enabled: nothing is enforced
// until an admin configures a limit, so "on" is safe.
export interface UsageLimitsConfig {
  enabled: boolean;
}

export const DEFAULT_USAGE_LIMITS_CONFIG: UsageLimitsConfig = { enabled: true };

// Pure: tolerant parse of the stored JSON, falling back to the default on any
// malformed value so a bad row never disables (or silently enables) enforcement
// in a surprising way.
export const parseUsageLimitsConfig = (raw: string): UsageLimitsConfig => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { enabled?: unknown }).enabled === "boolean"
    ) {
      return { enabled: (parsed as { enabled: boolean }).enabled };
    }
    return DEFAULT_USAGE_LIMITS_CONFIG;
  } catch {
    return DEFAULT_USAGE_LIMITS_CONFIG;
  }
};

// SIEM streaming (ADR-033 §4). Audit events are forwarded to an external sink
// (Splunk HEC, Microsoft Sentinel, syslog-over-HTTP) after the primary write
// commits. Stored as one JSON row; the token is a secret (see sensitive keys).
export type SiemFormat = "json" | "cef";

export interface SiemConfig {
  enabled: boolean;
  endpoint: string;
  format: SiemFormat;
  token: string;
}

export const DEFAULT_SIEM_CONFIG: SiemConfig = {
  enabled: false,
  endpoint: "",
  format: "json",
  token: "",
};

// A SIEM is live only when explicitly enabled with an endpoint to post to.
export const isSiemConfigured = (config: SiemConfig): boolean =>
  config.enabled && config.endpoint.length > 0;

const isSiemFormat = (value: unknown): value is SiemFormat =>
  value === "json" || value === "cef";

// Tolerant parse: a malformed row falls back to "off" rather than throwing on
// the audit write path.
export const parseSiemConfig = (raw: string, fallback: SiemConfig = DEFAULT_SIEM_CONFIG): SiemConfig => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return fallback;
    const source = parsed as Record<string, unknown>;
    return {
      enabled: typeof source.enabled === "boolean" ? source.enabled : fallback.enabled,
      endpoint:
        typeof source.endpoint === "string" && source.endpoint.length > 0
          ? source.endpoint
          : fallback.endpoint,
      format: isSiemFormat(source.format) ? source.format : fallback.format,
      token:
        typeof source.token === "string" && source.token.length > 0 ? source.token : fallback.token,
    };
  } catch {
    return fallback;
  }
};

// First-run onboarding state (ADR-041 §1). One non-sensitive JSON row in
// admin_system_settings gates the setup wizard: it opens for an authenticated
// admin while `completed` is false and never auto-reappears once true. A fresh
// install has no row, which reads as not-completed.
export interface OnboardingState {
  completed: boolean;
  completedAt: string | null;
}

export const DEFAULT_ONBOARDING_STATE: OnboardingState = {
  completed: false,
  completedAt: null,
};

// Deployment-wide Step 1 choice (ADR-041 §3). `multiOrganisation` records the
// intent behind the "multiple organisations" checkbox; the org-resolution
// strategy is driven separately from it. Non-sensitive.
export interface DeploymentConfig {
  multiOrganisation: boolean;
}

export const DEFAULT_DEPLOYMENT_CONFIG: DeploymentConfig = {
  multiOrganisation: false,
};

// Tolerant parse: a missing or malformed row reads as an unconfigured install
// (not completed) rather than throwing on the layout gate path.
export const parseOnboardingState = (
  raw: string,
  fallback: OnboardingState = DEFAULT_ONBOARDING_STATE,
): OnboardingState => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return fallback;
    const source = parsed as Record<string, unknown>;
    return {
      completed: typeof source.completed === "boolean" ? source.completed : fallback.completed,
      completedAt:
        typeof source.completedAt === "string" ? source.completedAt : fallback.completedAt,
    };
  } catch {
    return fallback;
  }
};

// Tolerant parse: a malformed row falls back to single-organisation so a bad
// value never silently switches an install into multi-org resolution.
export const parseDeploymentConfig = (
  raw: string,
  fallback: DeploymentConfig = DEFAULT_DEPLOYMENT_CONFIG,
): DeploymentConfig => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return fallback;
    const source = parsed as Record<string, unknown>;
    return {
      multiOrganisation:
        typeof source.multiOrganisation === "boolean"
          ? source.multiOrganisation
          : fallback.multiOrganisation,
    };
  } catch {
    return fallback;
  }
};

export const AI_CONFIG_SETTING_KEY = "ai_config";
export const SIEM_CONFIG_SETTING_KEY = "siem_config";
export const STORAGE_CONFIG_SETTING_KEY = "storage_config";
export const REGISTRATION_ENABLED_SETTING_KEY = "registration_enabled";
export const SESSION_UPLOAD_CONFIG_SETTING_KEY = "session_upload_config";
export const EXTRACTION_CONFIG_SETTING_KEY = "extraction_config";
export const DOCUMENT_GENERATION_CONFIG_SETTING_KEY = "document_generation_config";
export const EMAIL_CONFIG_SETTING_KEY = "email_config";
export const EMBEDDINGS_CONFIG_SETTING_KEY = "embeddings_config";
export const N8N_CONFIG_SETTING_KEY = "n8n_config";
export const NOTIFICATION_PREFS_SETTING_KEY = "notification_prefs";
export const AUTH_CONFIG_SETTING_KEY = "auth_config";
export const DIRECTORY_CONFIG_SETTING_KEY = "directory_config";
export const USAGE_LIMITS_CONFIG_SETTING_KEY = "usage_limits_config";
export const ONBOARDING_STATE_SETTING_KEY = "onboarding_state";
export const DEPLOYMENT_CONFIG_SETTING_KEY = "deployment_config";
// The one-time bootstrap token (ADR-041 §0). Persisted (not in .env) so it
// survives restarts and is identical across launch methods; created only while
// no admin exists and deleted by createAdmin on success. Non-sensitive: it is
// printed to server logs by design and guards nothing once an admin exists.
export const SETUP_TOKEN_SETTING_KEY = "setup_token";

// System-setting keys whose stored value carries integration credentials (API
// keys, secret access keys, OAuth client secrets, SMTP passwords). Their value
// is encrypted at rest by the settings repository; other keys (feature flags,
// budgets, prefs) stay plaintext so they remain queryable on public/hot paths.
export const SENSITIVE_SETTING_KEYS: ReadonlySet<string> = new Set([
  AI_CONFIG_SETTING_KEY,
  STORAGE_CONFIG_SETTING_KEY,
  N8N_CONFIG_SETTING_KEY,
  AUTH_CONFIG_SETTING_KEY,
  DIRECTORY_CONFIG_SETTING_KEY,
  EMAIL_CONFIG_SETTING_KEY,
  SIEM_CONFIG_SETTING_KEY,
  SIGNATURE_CONFIG_SETTING_KEY,
]);

export const isSensitiveSettingKey = (key: string): boolean =>
  SENSITIVE_SETTING_KEYS.has(key);
