import type { PermissionKey } from "@wayfinder/domain";
import { describe, expect, it } from "vitest";
import type { Container } from "#api/lib/container";
import { userRouter } from "./routers/user";
import { createCallerFactory, type TrpcContext } from "./trpc";

const createCaller = createCallerFactory(userRouter);

const contextWith = (overrides: Partial<TrpcContext>): TrpcContext => ({
  container: {} as Container,
  userId: "user-1",
  authSessionId: null,
  isAdmin: false,
  impersonatorId: null,
  impersonationCookie: null,
  permissions: new Set<PermissionKey>(["admin:users"]),
  headers: new Headers(),
  ...overrides,
});

describe("user.viewer", () => {
  it("answers a signed-out visitor with nobody, rather than an error for the log", async () => {
    await expect(createCaller(contextWith({ userId: null })).viewer()).resolves.toBeNull();
  });

  it("describes the simulated person while an admin is viewing as them", async () => {
    const viewer = await createCaller(contextWith({ impersonatorId: "admin-1" })).viewer();

    expect(viewer).toEqual({ isAdmin: false, isSimulated: true, permissions: ["admin:users"] });
  });
});
