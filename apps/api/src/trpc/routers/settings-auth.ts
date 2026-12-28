import { TRPCError } from "@trpc/server";
import { OIDC_PROVIDER_ID } from "@wayfinder/adapters";
import { z } from "zod";
import {
  AUTH_CONFIG_SETTING_KEY,
  DEFAULT_OIDC_DISPLAY_NAME,
  OIDC_DISPLAY_NAME_MAX_LENGTH,
  isAtLeastOneMethodEnabled,
  isEntraConfigured,
  isOidcUsable,
  isPkiUsable,
  normaliseOidcIssuer,
  oidcIssuerProblem,
  isSelfServicePasswordResetAvailable,
  sessionPolicyViolations,
  type AuthConfig,
  type OidcSettings,
} from "@wayfinder/domain";
import { adminProcedure, publicProcedure } from "../trpc";
import { toTrpcError } from "../trpc-errors";
import { apiKeyState } from "./settings-secrets";

// The auth card's input contract, kept beside the merge it feeds so the two
// stay in step when a method is added.
export const authConfigInputSchema = z.object({
  emailPasswordEnabled: z.boolean(),
  entraEnabled: z.boolean(),
  entra: z.object({
    tenantId: z.string().default(""),
    clientId: z.string().default(""),
    // Empty/omitted secret keeps the stored one — admins can't read it back.
    clientSecret: z.string().nullable().optional(),
  }),
  // Omitted by an older client: keep whatever is stored rather than reading the
  // absence as "turn PKI off".
  pkiEnabled: z.boolean().optional(),
  pki: z
    .object({
      sessionTtlHours: z.number().int().positive().max(24 * 30),
    })
    .optional(),
  // Omitted by an older client: keep whatever is stored, as for PKI.
  oidcEnabled: z.boolean().optional(),
  oidc: z
    .object({
      issuer: z.string().max(2048).default(""),
      clientId: z.string().max(512).default(""),
      // Empty/omitted secret keeps the stored one, as for Entra.
      clientSecret: z.string().nullable().optional(),
      scopes: z.string().max(512).default(""),
      displayName: z.string().max(OIDC_DISPLAY_NAME_MAX_LENGTH).default(""),
    })
    .optional(),
});

type AuthConfigInput = {
  emailPasswordEnabled: boolean;
  entraEnabled: boolean;
  entra: { tenantId: string; clientId: string; clientSecret?: string | null };
  pkiEnabled?: boolean;
  pki?: { sessionTtlHours: number };
  oidcEnabled?: boolean;
  oidc?: {
    issuer: string;
    clientId: string;
    clientSecret?: string | null;
    scopes: string;
    displayName: string;
  };
};

const keepStoredWhenBlank = (incoming: string | null | undefined, stored: string): string =>
  incoming && incoming.length > 0 ? incoming : stored;

const mergeOidcSettings = (
  incoming: NonNullable<AuthConfigInput["oidc"]> | undefined,
  stored: OidcSettings,
): OidcSettings => {
  if (!incoming) return stored;
  return {
    issuer: normaliseOidcIssuer(incoming.issuer),
    clientId: incoming.clientId.trim(),
    clientSecret: keepStoredWhenBlank(incoming.clientSecret, stored.clientSecret),
    scopes: incoming.scopes.trim(),
    displayName: incoming.displayName.trim() || DEFAULT_OIDC_DISPLAY_NAME,
  };
};

/**
 * Merge an incoming auth config with the stored one. A blank/omitted secret
 * keeps the previously-stored value so saving the form does not wipe a secret
 * the admin can never read back from the redacted display.
 */
export const mergeAuthConfig = (incoming: AuthConfigInput, stored: AuthConfig): AuthConfig => ({
  emailPasswordEnabled: incoming.emailPasswordEnabled,
  entraEnabled: incoming.entraEnabled,
  entra: {
    tenantId: incoming.entra.tenantId,
    clientId: incoming.entra.clientId,
    clientSecret: keepStoredWhenBlank(incoming.entra.clientSecret, stored.entra.clientSecret),
  },
  pkiEnabled: incoming.pkiEnabled ?? stored.pkiEnabled,
  pki: { sessionTtlHours: incoming.pki?.sessionTtlHours ?? stored.pki.sessionTtlHours },
  oidcEnabled: incoming.oidcEnabled ?? stored.oidcEnabled,
  oidc: mergeOidcSettings(incoming.oidc, stored.oidc),
  // Carried through untouched: the session policy shares this row but has its
  // own card and its own procedures, so saving auth methods must never rewrite
  // it (ADR-035 §4).
  sessionPolicy: stored.sessionPolicy,
});

// Minutes and counts only — the wider "is this policy sane" question belongs to
// the domain, which the router asks through sessionPolicyViolations.
export const sessionPolicyInputSchema = z.object({
  idleTimeoutMinutes: z.number().int().min(0).max(60 * 24 * 30),
  absoluteTimeoutMinutes: z.number().int().min(0).max(60 * 24 * 30),
  concurrentSessionLimit: z.number().int().min(0).max(100),
  evictionStrategy: z.enum(["evict_oldest", "refuse"]),
});

// Everything the settings router exposes for sign-in methods and session
// lifecycle, kept beside the schemas and the merge they depend on. Spread into
// the settings router so the client-facing procedure names are unchanged.
export const authSettingsProcedures = {
  getAuthConfig: adminProcedure.query(async ({ ctx }) => {
    const config = await ctx.container.runtimeConfig.getAuthConfig();
    return {
      emailPasswordEnabled: config.emailPasswordEnabled,
      entraEnabled: config.entraEnabled,
      entra: {
        tenantId: config.entra.tenantId,
        clientId: config.entra.clientId,
        clientSecret: apiKeyState(config.entra.clientSecret),
      },
      pkiEnabled: config.pkiEnabled,
      pki: {
        sessionTtlHours: config.pki.sessionTtlHours,
        // The boolean only. An admin-scoped response is still a network
        // payload, and the client has no business knowing which addresses the
        // trust anchor names (ADR-042 §1).
        envConfigured: ctx.container.runtimeConfig.isPkiEnvConfigured(),
      },
      redirectUri: `${ctx.container.env.BETTER_AUTH_URL}/api/auth/callback/microsoft`,
      oidcEnabled: config.oidcEnabled,
      oidc: { ...config.oidc, clientSecret: apiKeyState(config.oidc.clientSecret) },
      oidcRedirectUri: `${ctx.container.env.BETTER_AUTH_URL}/api/auth/callback/${OIDC_PROVIDER_ID}`,
      // Public URLs, not secrets: shown so the admin knows what will be accepted.
      oidcAllowedIssuers: ctx.container.oidcAllowedIssuers,
    };
  }),

  setAuthConfig: adminProcedure
    .input(authConfigInputSchema)
    .mutation(async ({ ctx, input }) => {
      const current = await ctx.container.runtimeConfig.getAuthConfig();
      const merged = mergeAuthConfig(input, current);
      const envHasTrustedProxies = ctx.container.runtimeConfig.isPkiEnvConfigured();

      // A disabled checkbox is a UI affordance, not an authorisation check.
      if (merged.pkiEnabled && !envHasTrustedProxies) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Certificate sign-in cannot be enabled until PKI_TRUSTED_PROXY_IPS is set in the environment.",
        });
      }

      // Checked whenever an issuer is stored, not only when OIDC is on: switching
      // it on later must not be what lets a disallowed issuer through.
      if (merged.oidc.issuer.length > 0) {
        const issuerProblem = oidcIssuerProblem(merged.oidc.issuer, ctx.container.oidcAllowedIssuers);
        if (issuerProblem) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `OpenID Connect: ${issuerProblem}.` });
        }
      }

      const environment = {
        pkiTrustedProxies: envHasTrustedProxies,
        oidcAllowedIssuers: ctx.container.oidcAllowedIssuers,
      };
      if (!isAtLeastOneMethodEnabled(merged, environment)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "At least one usable sign-in method must stay enabled. Certificate sign-in does not count while PKI_TRUSTED_PROXY_IPS is unset, and OpenID Connect does not count until its issuer, client ID and client secret are set.",
        });
      }
      const result = await ctx.container.repos.systemSettings.set(
        AUTH_CONFIG_SETTING_KEY,
        JSON.stringify(merged),
      );
      if (result.error) throw toTrpcError(result.error);
      ctx.container.runtimeConfig.invalidateAuth();
      // Who changed sign-in, and where OIDC now trusts identities from: an
      // issuer an admin repointed must always be traceable. Secrets are never
      // recorded, only whether they changed.
      await ctx.container.services.auditLogger.log({
        actorId: ctx.userId,
        action: "settings.auth.updated",
        resourceType: "system_setting",
        resourceId: AUTH_CONFIG_SETTING_KEY,
        metadata: {
          emailPasswordEnabled: merged.emailPasswordEnabled,
          entraEnabled: merged.entraEnabled,
          entraTenantId: merged.entra.tenantId,
          entraSecretChanged: merged.entra.clientSecret !== current.entra.clientSecret,
          pkiEnabled: merged.pkiEnabled,
          oidcEnabled: merged.oidcEnabled,
          oidcIssuer: merged.oidc.issuer,
          oidcClientId: merged.oidc.clientId,
          oidcSecretChanged: merged.oidc.clientSecret !== current.oidc.clientSecret,
        },
      });
      return { ok: true };
    }),

  getSessionPolicy: adminProcedure.query(async ({ ctx }) => {
    const config = await ctx.container.runtimeConfig.getAuthConfig();
    return config.sessionPolicy;
  }),

  setSessionPolicy: adminProcedure
    .input(sessionPolicyInputSchema)
    .mutation(async ({ ctx, input }) => {
      const violations = sessionPolicyViolations(input);
      if (violations.length > 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: violations.join(" ") });
      }

      const current = await ctx.container.runtimeConfig.getAuthConfig();
      const result = await ctx.container.repos.systemSettings.set(
        AUTH_CONFIG_SETTING_KEY,
        JSON.stringify({ ...current, sessionPolicy: input }),
      );
      if (result.error) throw toTrpcError(result.error);
      // The policy rides the auth config, so this is the invalidation that
      // applies it — there is no separate session-policy cache (ADR-035 §4).
      ctx.container.runtimeConfig.invalidateAuth();
      return { ok: true };
    }),

  // Public so the unauthenticated /login page can render the right controls.
  enabledAuthMethods: publicProcedure.query(async ({ ctx }) => {
    const config = await ctx.container.runtimeConfig.getAuthConfig();
    // Read live rather than from the cached auth instance: an admin who has just
    // configured email should get the "Forgot password?" link without a restart.
    const emailConfigured = await ctx.container.services.emailSender.isConfigured();
    return {
      emailPassword: config.emailPasswordEnabled,
      entra: config.entraEnabled && isEntraConfigured(config.entra),
      oidc: isOidcUsable(config, ctx.container.oidcAllowedIssuers),
      oidcLabel: config.oidc.displayName,
      pki: isPkiUsable(config, ctx.container.runtimeConfig.isPkiEnvConfigured()),
      passwordReset: isSelfServicePasswordResetAvailable(config, emailConfigured),
    };
  }),
};
