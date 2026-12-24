import {
  DEFAULT_ORGANISATION_RESOLUTION,
  domainError,
  emailDomainOf,
  err,
  ok,
  parseOrganisationResolution,
  parseOrganisationsEnabled,
  resolveOrganisation,
  ORGANISATION_RESOLUTION_SETTING_KEY,
  ORGANISATIONS_ENABLED_SETTING_KEY,
  type IOrganisationRepository,
  type ISsoClaimReader,
  type ISystemSettingsRepository,
  type IUserRepository,
  type OrganisationResolution,
  type Result,
} from "@wayfinder/domain";
import { CreateOrganisation } from "./create-organisation";

// What the caller (a first-login gate) should do next.
export type OrganisationSignInOutcome =
  // The user has an organisation, or one was just auto-assigned. Nothing to show.
  | { status: "resolved" }
  // The user must be prompted to create or join (self_nomination, or an
  // email-domain miss with onUnmatched=nominate).
  | { status: "nominate" }
  // Nothing to do: admin strategy, or no organisation could be determined.
  | { status: "none" };

// Runs the membership-resolution strategy against a user on sign-in (ADR-038 §4).
// Automatic strategies (email_domain, sso_claim) assign here; strategies that
// need a prompt return `nominate` for the UI gate.
export class ResolveOrganisationOnSignIn {
  constructor(
    private readonly users: IUserRepository,
    private readonly organisations: IOrganisationRepository,
    private readonly systemSettings: ISystemSettingsRepository,
    private readonly ssoClaims: ISsoClaimReader,
  ) {}

  async execute(userId: string): Promise<Result<OrganisationSignInOutcome>> {
    const userResult = await this.users.findById(userId);
    if (userResult.error) return userResult;
    const user = userResult.data;
    if (!user) return err(domainError("NOT_FOUND", "User not found."));
    if (user.organisationId) return ok({ status: "resolved" });

    // With organisations disabled the whole feature is dormant — never prompt a
    // user to nominate, regardless of the configured strategy (ADR-038).
    const enabledResult = await this.systemSettings.get(ORGANISATIONS_ENABLED_SETTING_KEY);
    if (enabledResult.error) return enabledResult;
    if (!parseOrganisationsEnabled(enabledResult.data?.value)) return ok({ status: "none" });

    const configResult = await this.systemSettings.get(ORGANISATION_RESOLUTION_SETTING_KEY);
    if (configResult.error) return configResult;
    const config = configResult.data?.value
      ? parseOrganisationResolution(configResult.data.value)
      : DEFAULT_ORGANISATION_RESOLUTION;

    const claimResult = await this.readClaim(userId, config);
    if (claimResult.error) return claimResult;

    const decision = resolveOrganisation(config, {
      claim: { value: claimResult.data },
      email: { domain: emailDomainOf(user.email), verified: user.emailVerified },
    });

    if (decision.kind === "assignExisting") {
      const organisation = await this.organisations.findById(decision.organisationId);
      if (organisation.error) return organisation;
      if (!organisation.data) return ok({ status: "none" });
      return this.assign(userId, decision.organisationId);
    }
    if (decision.kind === "resolveByClaim") {
      const organisationId = await this.findOrCreateByName(decision.claimValue);
      if (organisationId.error) return organisationId;
      if (!organisationId.data) return ok({ status: "none" });
      return this.assign(userId, organisationId.data);
    }
    if (decision.kind === "nominate") return ok({ status: "nominate" });
    // "noop" | "unaffiliated" | "createNominated" — nothing the gate can act on.
    return ok({ status: "none" });
  }

  private async readClaim(
    userId: string,
    config: OrganisationResolution,
  ): Promise<Result<string | null>> {
    if (config.strategy !== "sso_claim" || !config.ssoClaim?.claimName) return ok(null);
    return this.ssoClaims.readClaim(userId, config.ssoClaim.claimName);
  }

  // Matched on the name rather than the slug: distinct names can share a slug,
  // and a user must never land in an organisation their claim does not name.
  // Two organisations with the claimed name are ambiguous, so neither is chosen.
  private async findOrCreateByName(claimValue: string): Promise<Result<string | null>> {
    const all = await this.organisations.list();
    if (all.error) return all;
    const wanted = claimValue.toLowerCase();
    const matches = all.data.filter((organisation) => organisation.name.trim().toLowerCase() === wanted);
    if (matches.length > 1) return ok(null);
    if (matches[0]) return ok(matches[0].id);

    const created = await new CreateOrganisation(this.organisations).execute({ name: claimValue });
    if (created.error) return created;
    return ok(created.data.id);
  }

  private async assign(
    userId: string,
    organisationId: string,
  ): Promise<Result<OrganisationSignInOutcome>> {
    const updated = await this.users.update(userId, { organisationId });
    if (updated.error) return updated;
    return ok({ status: "resolved" });
  }
}
