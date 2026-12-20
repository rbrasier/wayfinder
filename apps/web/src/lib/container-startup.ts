import { seedAdmin, seedRoles as seedSystemRoles } from "@wayfinder/adapters";
import type { IFeatureFlagRoleRepository, IObjectStorage, IRoleRepository, IUserRepository } from "@wayfinder/domain";

export interface BackgroundInitialisation {
  readonly objectStorage: IObjectStorage;
  readonly users: IUserRepository;
  readonly roles: IRoleRepository;
  readonly featureFlagRoles: IFeatureFlagRoleRepository;
  readonly adminSeedEmail: string | undefined;
  readonly logger: { warn: (message: string, meta?: Record<string, unknown>) => void };
  // Injectable so the ordering can be tested without a database.
  readonly seedRoles?: typeof seedSystemRoles;
}

/**
 * Fire-and-forget work the container starts once it is wired: bucket setup,
 * then promoting the seeded admin and seeding the system roles. Both are
 * idempotent, never overwrite admin edits, and a failure is logged and retried
 * on the next server start rather than taking the process down.
 */
export const startBackgroundInitialisation = (input: BackgroundInitialisation): void => {
  const seedRoles = input.seedRoles ?? seedSystemRoles;

  input.objectStorage.initialise().catch((error: unknown) => {
    input.logger.warn("MinIO initialisation failed — object storage unavailable until the server restarts", { error });
  });

  void (async () => {
    await seedAdmin(input.users, input.adminSeedEmail);
    await seedRoles(input.roles, input.featureFlagRoles);
  })().catch((error: unknown) => {
    input.logger.warn("Role/admin seeding failed — will retry on next server start", { error });
  });
};
