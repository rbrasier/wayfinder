import { z } from "zod";

// A 32-byte key as 64 hex chars or a base64-encoded 32-byte value. Required so a
// deployment can never silently fall back to storing integration credentials in
// plaintext; generate with `openssl rand -hex 32`.
const settingsEncryptionKeySchema = z
  .string()
  .refine(
    (value) => {
      const trimmed = value.trim();
      if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return true;
      return Buffer.from(trimmed, "base64").length === 32;
    },
    {
      message:
        "SETTINGS_ENCRYPTION_KEY must be 64 hex chars or a base64-encoded 32-byte value (e.g. `openssl rand -hex 32`).",
    },
  );

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  DATABASE_URL: z.string().url(),
  // Per-instance Postgres connection pool size. Keep low for dev; in production
  // size it so `DATABASE_POOL_MAX × instances < Postgres max_connections`, ideally
  // behind a transaction-mode pooler. See the scaling-current-stack phase doc.
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
  // Direct database URL for the session event bus's LISTEN connection (scaling
  // wall #2). LISTEN needs a session-mode connection, so once a transaction-mode
  // pooler fronts DATABASE_URL this must point at the direct endpoint. Defaults
  // to DATABASE_URL, which is direct on the current stack.
  DATABASE_LISTEN_URL: z.string().url().optional(),
  // Interval for the SSE keepalive comment on the session events stream. Keeps
  // proxies from closing an idle real-time connection between events.
  SSE_HEARTBEAT_MS: z.coerce.number().int().positive().default(25_000),
  // Short-TTL cache for session + permission resolution on the request path. A few
  // seconds removes the per-request auth DB round-trips while bounding staleness after
  // a logout or role change. Set to 0 to disable (e.g. a multi-instance deployment that
  // has not yet promoted this cache to a shared store). See the scaling-new-infrastructure phase doc.
  AUTH_CACHE_TTL_MS: z.coerce.number().int().nonnegative().default(5000),
  AUTH_CACHE_MAX_ENTRIES: z.coerce.number().int().positive().default(10000),
  // Per-instance ceiling on concurrent in-flight provider (LLM) calls. A single
  // turn issues several model calls, so under concurrent load this is what keeps a
  // web instance from stampeding a provider past its TPM/RPM limits (scaling wall
  // #5). 0 disables the limit (unbounded, the prior behaviour).
  LLM_MAX_CONCURRENCY: z.coerce.number().int().nonnegative().default(0),
  // Attempts (not retries) per provider call; backoff is applied only to rate
  // limits and transient 5xx/network errors, honouring any Retry-After header.
  LLM_MAX_ATTEMPTS: z.coerce.number().int().positive().default(4),
  // TTL for the near-static admin settings (org name, global instructions,
  // upload config) the chat stream route reads every turn (scaling wall #4).
  // They change only on an admin edit, so seconds of staleness is fine. 0
  // disables the cache (every turn re-reads).
  ADMIN_SETTINGS_CACHE_TTL_MS: z.coerce.number().int().nonnegative().default(30_000),
  // TTL for cached published flow-version snapshots (scaling wall #4). Published
  // versions are immutable, so this can be generous; a long TTL just keeps hot
  // snapshots resident. 0 disables the cache.
  FLOW_VERSION_CACHE_TTL_MS: z.coerce.number().int().nonnegative().default(300_000),
  // Server-side turn lease (scaling wall #3). A send that finds a fresh lease is
  // rejected with 409; a crashed turn's lease is taken over after this window, so
  // it must comfortably exceed p99 turn duration (long doc-gen turns re-stamp the
  // lease via a heartbeat while streaming).
  TURN_LEASE_SECONDS: z.coerce.number().int().positive().default(120),
  // How often a long, still-streaming turn re-stamps its lease so it never
  // expires under the holder. Keep well below TURN_LEASE_SECONDS × 1000.
  TURN_HEARTBEAT_MS: z.coerce.number().int().positive().default(30_000),
  // In-process rate limiting (code-quality phase, group F). Per-instance token
  // buckets on the auth and chat-stream POST endpoints, keyed by IP / user id.
  // `*_BURST` is the bucket capacity (largest instantaneous burst); `*_REFILL_
  // PER_SEC` is the sustained rate. Set a BURST to 0 to disable that limiter.
  // The IRateLimiter port is the seam the infrastructure phase promotes to a
  // shared store (Redis) when instance count > 1.
  AUTH_RATE_LIMIT_BURST: z.coerce.number().int().nonnegative().default(20),
  AUTH_RATE_LIMIT_REFILL_PER_SEC: z.coerce.number().nonnegative().default(1),
  CHAT_RATE_LIMIT_BURST: z.coerce.number().int().nonnegative().default(30),
  CHAT_RATE_LIMIT_REFILL_PER_SEC: z.coerce.number().nonnegative().default(1),
  // Hard cap on distinct rate-limit keys retained per limiter, bounding memory
  // under a flood of distinct IPs/users (oldest bucket evicted first).
  RATE_LIMIT_MAX_KEYS: z.coerce.number().int().positive().default(10_000),
  BETTER_AUTH_SECRET: z.string().min(16),
  SETTINGS_ENCRYPTION_KEY: settingsEncryptionKeySchema,
  BETTER_AUTH_URL: z.string().url().default("http://localhost:3000"),
  ADMIN_SEED_EMAIL: z.string().email().optional(),
  // Optional override for the one-time first-run setup token (ADR-041 §0). When
  // set it is the expected token for `bootstrap.createAdmin`; when blank the app
  // generates and persists one in the DB on first boot with no admin.
  SETUP_TOKEN: z.string().optional(),
  N8N_WEBHOOK_SECRET: z.string().optional(),
  // The A2A agents that agent steps may call: their Agent Card URLs, comma
  // separated, and an optional bearer token sent to them. Unset: agent steps are refused.
  A2A_AGENT_CARD_URLS: z
    .string()
    .optional()
    .refine(
      (value) => !value || value.split(",").map((url) => url.trim()).filter(Boolean).every((url) => URL.canParse(url)),
      "A2A_AGENT_CARD_URLS must be a comma-separated list of URLs",
    ),
  A2A_AUTH_TOKEN: z.string().optional(),
  // Shared secret the API scheduler heartbeat presents to the internal tick
  // endpoint. The endpoint refuses to fire unless this is set and matches.
  SCHEDULER_TICK_SECRET: z.string().optional(),
  // Set by the Lambda runtime itself. Lambda freezes the process once a response
  // is sent, so work queued by a request is left for the scheduler tick there.
  AWS_LAMBDA_FUNCTION_NAME: z.string().optional(),
  // How many due schedules one tick claims and fires. Raise it (with more API
  // workers) to drain a backlog faster; the claim is FOR UPDATE SKIP LOCKED so
  // concurrent ticks never double-fire (ADR-019, scaling wall #8).
  SCHEDULER_BATCH_SIZE: z.coerce.number().int().positive().default(50),
  AI_DEFAULT_PROVIDER: z.enum(["anthropic", "openai", "mistral", "bedrock"]).default("anthropic"),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  MISTRAL_API_KEY: z.string().optional(),
  AWS_BEDROCK_REGION: z.string().optional(),
  AWS_BEDROCK_ACCESS_KEY_ID: z.string().optional(),
  AWS_BEDROCK_SECRET_ACCESS_KEY: z.string().optional(),
  // Embeddings (ADR-017): default provider + local-model controls. The admin
  // setting overrides EMBEDDINGS_PROVIDER at runtime.
  EMBEDDINGS_PROVIDER: z.enum(["local", "openai", "mistral", "bedrock"]).default("local"),
  EMBEDDINGS_LOCAL_MODEL_PATH: z.string().optional(),
  EMBEDDINGS_ALLOW_REMOTE_MODELS: z.enum(["true", "false"]).optional(),
  EMBEDDINGS_CACHE_DIR: z.string().optional(),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  LANGFUSE_HOST: z.string().url().optional(),
  AUTH_METHOD: z
    .enum(["email-password", "pki", "pki-and-email-password", "google-oauth", "other"])
    .default("email-password"),
  PKI_TRUSTED_PROXY_IPS: z.string().optional(),
  PKI_SESSION_TTL_HOURS: z.coerce.number().int().positive().default(8),
  MINIO_ENDPOINT: z.string().default("localhost"),
  MINIO_PORT: z.coerce.number().int().default(9000),
  MINIO_ACCESS_KEY: z.string().default("minioadmin"),
  MINIO_SECRET_KEY: z.string().default("minioadmin"),
  MINIO_BUCKET: z.string().default("wayfinder-documents"),
  MINIO_USE_SSL: z
    .string()
    .transform((v) => v === "true")
    .default(false),
  // Ignored by MinIO; required by Amazon S3, which signs with the bucket region.
  MINIO_REGION: z.string().default(""),
  // MinIO serves path-style addressing; Amazon S3 wants virtual-hosted style.
  MINIO_PATH_STYLE: z
    .string()
    .transform((v) => v !== "false")
    .default(true),
  // Email notifications (ADR-023). When SMTP_TRANSPORT_MODE is set the env
  // transport takes precedence over the admin-settings SMTP config, so leaving
  // it blank is what lets the setup wizard's email config take effect.
  NOTIFICATIONS_ENABLED: z
    .string()
    .transform((v) => v === "true")
    .default(false),
  SMTP_TRANSPORT_MODE: z.enum(["oauth2", "smtp", "stream"]).optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().optional(),
  SMTP_SECURE: z
    .string()
    .transform((v) => v === "true")
    .default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  M365_TENANT_ID: z.string().optional(),
  M365_CLIENT_ID: z.string().optional(),
  M365_CLIENT_SECRET: z.string().optional(),
  // Host overrides for Microsoft Graph, env-only for the same reason
  // ENTRA_AUTHORITY is: a directory lookup must not be repointable from a
  // settings form. Unset, the real Microsoft hosts are used. Set both to drive
  // the local mock Graph (restart.sh --with-mocks) — they are inert on their
  // own, because Graph is only consulted once all three M365 credentials are set.
  M365_GRAPH_BASE_URL: z.string().url().optional(),
  M365_AUTHORITY: z.string().url().optional(),
  // Microsoft Entra ID sign-in (ADR-025). Fallbacks the admin-settings auth
  // config overrides — the DB row takes precedence when present.
  ENTRA_TENANT_ID: z.string().optional(),
  ENTRA_CLIENT_ID: z.string().optional(),
  ENTRA_CLIENT_SECRET: z.string().optional(),
  // Overrides the login.microsoftonline.com host that every Entra endpoint is
  // derived from. Env-only and deliberately absent from the admin card: the
  // sign-in flow must not be repointable at an arbitrary host from the UI.
  // Used by the local mock Entra server (restart.sh --with-mocks).
  ENTRA_AUTHORITY: z.string().url().optional(),
  // Sign-in through an OpenID Connect provider with a discovery document (such as
  // Amazon Cognito, Keycloak, Okta or Auth0). Env-only, for the same reason as
  // ENTRA_AUTHORITY: sign-in links accounts by email, so repointing the issuer
  // must take a deployment change. Offered only when issuer, client id and secret
  // are all set; it never creates accounts.
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  OIDC_SCOPES: z.string().optional(),
  // The name on the sign-in button: "Sign in with <name>". Defaults to "SSO".
  OIDC_DISPLAY_NAME: z.string().max(40).optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | null = null;
export const serverEnv = (): ServerEnv => {
  if (cached) return cached;
  // `set -a; source .env` exports a blank line (ADMIN_SEED_EMAIL=) as an empty
  // string, and Zod counts "" as a value that fails .email()/.url() rather than
  // as an absent one — which made the documented `cp .env.example .env` start
  // throw on every request. Strip blanks so an unfilled optional reads as unset.
  const provided = Object.fromEntries(
    Object.entries(process.env).map(([key, value]) => [key, value === "" ? undefined : value]),
  );
  cached = serverEnvSchema.parse(provided);
  return cached;
};
