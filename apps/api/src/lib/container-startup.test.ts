import { describe, expect, it, vi } from "vitest";
import type { IFeatureFlagRoleRepository, IObjectStorage, IRoleRepository, IUserRepository } from "@wayfinder/domain";
import { startBackgroundInitialisation } from "./container-startup";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const dependencies = (overrides: { initialise?: () => Promise<void>; findByEmail?: () => Promise<unknown> }) => {
  const logger = { warn: vi.fn() };
  return {
    logger,
    input: {
      objectStorage: { initialise: overrides.initialise ?? (async () => undefined) } as unknown as IObjectStorage,
      users: {
        findByEmail: overrides.findByEmail ?? (async () => ({ data: null })),
      } as unknown as IUserRepository,
      roles: {} as IRoleRepository,
      featureFlagRoles: {} as IFeatureFlagRoleRepository,
      adminSeedEmail: "admin@example.com",
      logger,
      seedRoles: vi.fn(async () => undefined),
    },
  };
};

describe("startBackgroundInitialisation", () => {
  // Startup must not crash the process: each failure is logged and retried at next start.
  it("logs, rather than throws, when object storage cannot initialise", async () => {
    const { input, logger } = dependencies({ initialise: async () => Promise.reject(new Error("down")) });

    startBackgroundInitialisation(input);
    await flush();

    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/MinIO initialisation failed/), expect.anything());
  });

  it("logs, rather than throws, when seeding fails", async () => {
    const { input, logger } = dependencies({ findByEmail: async () => Promise.reject(new Error("db down")) });

    startBackgroundInitialisation(input);
    await flush();

    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/Role\/admin seeding failed/), expect.anything());
    expect(input.seedRoles).not.toHaveBeenCalled();
  });

  it("seeds the roles after the admin", async () => {
    const { input, logger } = dependencies({});

    startBackgroundInitialisation(input);
    await flush();

    expect(input.seedRoles).toHaveBeenCalledWith(input.roles, input.featureFlagRoles);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
