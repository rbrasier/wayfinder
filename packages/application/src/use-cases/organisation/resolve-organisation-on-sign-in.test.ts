import { describe, expect, it } from "vitest";
import {
  ok,
  type ISystemSettingsRepository,
  type OrganisationResolution,
  type Result,
  type SystemSetting,
  type User,
} from "@wayfinder/domain";
import { ResolveOrganisationOnSignIn } from "./resolve-organisation-on-sign-in";

const ORG = {
  id: "org-hr",
  name: "HR",
  slug: "hr",
  createdAt: new Date(),
  updatedAt: new Date(),
};

const makeUser = (overrides: Partial<User> = {}): User => ({
  id: "user-1",
  email: "person@hr.acme.com",
  name: null,
  role: null,
  team: null,
  organisationId: null,
  emailVerified: true,
  isAdmin: false,
  welcomeTourCompletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

class FakeUsers {
  updates: Array<{ id: string; organisationId: string | null }> = [];
  constructor(private readonly user: User) {}
  async findById(id: string): Promise<Result<User | null>> {
    return ok(id === this.user.id ? this.user : null);
  }
  async update(id: string, patch: { organisationId?: string | null }): Promise<Result<User>> {
    this.updates.push({ id, organisationId: patch.organisationId ?? null });
    return ok({ ...this.user, organisationId: patch.organisationId ?? null });
  }
}

class FakeOrganisations {
  constructor(readonly rows: Array<typeof ORG> = [ORG]) {}
  async findById(id: string): Promise<Result<typeof ORG | null>> {
    return ok(this.rows.find((row) => row.id === id) ?? null);
  }
  async findBySlug(slug: string): Promise<Result<typeof ORG | null>> {
    return ok(this.rows.find((row) => row.slug === slug) ?? null);
  }
  async list(): Promise<Result<Array<typeof ORG>>> {
    return ok(this.rows);
  }
  async create(input: { name: string; slug: string }): Promise<Result<typeof ORG>> {
    const created = { ...ORG, id: `org-${input.slug}`, name: input.name, slug: input.slug };
    this.rows.push(created);
    return ok(created);
  }
}

class FakeSettings implements Partial<ISystemSettingsRepository> {
  constructor(
    private readonly config: OrganisationResolution | null,
    private readonly enabled = true,
  ) {}
  async get(key: string): Promise<Result<SystemSetting | null>> {
    if (key === "organisations_enabled") {
      return ok({ key, value: this.enabled ? "true" : "false", updatedAt: new Date() } as SystemSetting);
    }
    if (!this.config) return ok(null);
    return ok({
      key: "organisation_resolution",
      value: JSON.stringify(this.config),
      updatedAt: new Date(),
    } as SystemSetting);
  }
}

const build = (
  user: User,
  config: OrganisationResolution | null,
  enabled = true,
  claims: Record<string, string> = {},
  organisations = new FakeOrganisations([ORG]),
) => {
  const users = new FakeUsers(user);
  const useCase = new ResolveOrganisationOnSignIn(
    users as never,
    organisations as never,
    new FakeSettings(config, enabled) as never,
    { readClaim: async (_userId: string, claimName: string) => ok(claims[claimName] ?? null) },
  );
  return { users, organisations, useCase };
};

describe("ResolveOrganisationOnSignIn", () => {
  it("is a no-op when the user already has an organisation", async () => {
    const { users, useCase } = build(makeUser({ organisationId: "org-hr" }), {
      strategy: "email_domain",
      emailDomain: { domainToOrg: [{ domain: "hr.acme.com", organisationId: "org-hr" }], onUnmatched: "unaffiliated" },
    });
    const result = await useCase.execute("user-1");
    expect(result.data).toEqual({ status: "resolved" });
    expect(users.updates).toEqual([]);
  });

  it("auto-assigns a verified matching email domain", async () => {
    const { users, useCase } = build(makeUser(), {
      strategy: "email_domain",
      emailDomain: { domainToOrg: [{ domain: "hr.acme.com", organisationId: "org-hr" }], onUnmatched: "unaffiliated" },
    });
    const result = await useCase.execute("user-1");
    expect(result.data).toEqual({ status: "resolved" });
    expect(users.updates).toEqual([{ id: "user-1", organisationId: "org-hr" }]);
  });

  it("does not assign from an unverified email", async () => {
    const { users, useCase } = build(makeUser({ emailVerified: false }), {
      strategy: "email_domain",
      emailDomain: { domainToOrg: [{ domain: "hr.acme.com", organisationId: "org-hr" }], onUnmatched: "unaffiliated" },
    });
    const result = await useCase.execute("user-1");
    expect(result.data).toEqual({ status: "none" });
    expect(users.updates).toEqual([]);
  });

  it("asks the user to nominate under the self_nomination strategy", async () => {
    const { useCase } = build(makeUser(), {
      strategy: "self_nomination",
      selfNomination: { mode: "create_or_join" },
    });
    const result = await useCase.execute("user-1");
    expect(result.data).toEqual({ status: "nominate" });
  });

  it("does nothing when organisations are disabled, even under self_nomination", async () => {
    const { users, useCase } = build(
      makeUser(),
      { strategy: "self_nomination", selfNomination: { mode: "create_or_join" } },
      false,
    );
    const result = await useCase.execute("user-1");
    expect(result.data).toEqual({ status: "none" });
    expect(users.updates).toEqual([]);
  });

  it("asks the user to nominate when email domain is unmatched with onUnmatched=nominate", async () => {
    const { useCase } = build(makeUser({ email: "person@unknown.io" }), {
      strategy: "email_domain",
      emailDomain: { domainToOrg: [], onUnmatched: "nominate" },
    });
    const result = await useCase.execute("user-1");
    expect(result.data).toEqual({ status: "nominate" });
  });

  it("does nothing under the admin strategy", async () => {
    const { users, useCase } = build(makeUser(), { strategy: "admin" });
    const result = await useCase.execute("user-1");
    expect(result.data).toEqual({ status: "none" });
    expect(users.updates).toEqual([]);
  });

  describe("sso_claim", () => {
    const config: OrganisationResolution = { strategy: "sso_claim", ssoClaim: { claimName: "org" } };

    it("assigns the organisation the claim names, ignoring case", async () => {
      const { users, organisations, useCase } = build(makeUser(), config, true, { org: "hr" });
      expect((await useCase.execute("user-1")).data).toEqual({ status: "resolved" });
      expect(users.updates).toEqual([{ id: "user-1", organisationId: "org-hr" }]);
      expect(organisations.rows).toHaveLength(1);
    });

    it("creates the organisation when the claim value is new", async () => {
      const { users, organisations, useCase } = build(makeUser(), config, true, { org: "Finance" });
      expect((await useCase.execute("user-1")).data).toEqual({ status: "resolved" });
      expect(organisations.rows.map((row) => row.name)).toEqual(["HR", "Finance"]);
      expect(users.updates).toEqual([{ id: "user-1", organisationId: "org-finance" }]);
    });

    it("keeps names apart when only their slugs match", async () => {
      const existing = { ...ORG, id: "org-a-b", name: "A & B", slug: "a-b" };
      const { users, useCase } = build(makeUser(), config, true, { org: "A B" }, new FakeOrganisations([existing]));
      await useCase.execute("user-1");
      expect(users.updates).toEqual([{ id: "user-1", organisationId: "org-a-b-2" }]);
    });

    it("assigns nobody when two organisations share the claimed name", async () => {
      const twin = { ...ORG, id: "org-hr-2", slug: "hr-2" };
      const { users, useCase } = build(makeUser(), config, true, { org: "HR" }, new FakeOrganisations([ORG, twin]));
      expect((await useCase.execute("user-1")).data).toEqual({ status: "none" });
      expect(users.updates).toEqual([]);
    });

    it("leaves the user unaffiliated when the claim is absent", async () => {
      const { users, useCase } = build(makeUser(), config);
      expect((await useCase.execute("user-1")).data).toEqual({ status: "none" });
      expect(users.updates).toEqual([]);
    });

    it("never moves a user who already has an organisation", async () => {
      const { users, useCase } = build(makeUser({ organisationId: "org-hr" }), config, true, { org: "Finance" });
      await useCase.execute("user-1");
      expect(users.updates).toEqual([]);
    });
  });
});
