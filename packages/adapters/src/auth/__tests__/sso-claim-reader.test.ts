import { describe, expect, it } from "vitest";
import type { Database } from "../../db/client";
import { DrizzleSsoClaimReader } from "../sso-claim-reader";

const tokenWith = (claims: Record<string, unknown>): string =>
  ["header", Buffer.from(JSON.stringify(claims)).toString("base64url"), "signature"].join(".");

const readerOver = (rows: Array<{ idToken: string | null }>): DrizzleSsoClaimReader => {
  const query = {
    from: () => query,
    where: () => query,
    orderBy: () => query,
    limit: async () => rows,
  };
  return new DrizzleSsoClaimReader({ select: () => query } as unknown as Database);
};

describe("DrizzleSsoClaimReader", () => {
  it("reads the named claim from the stored token", async () => {
    const reader = readerOver([{ idToken: tokenWith({ organisation: "Finance" }) }]);
    expect((await reader.readClaim("user-1", "organisation")).data).toBe("Finance");
  });

  it.each([
    ["the user has no single sign-on account", []],
    ["the claim is absent", [{ idToken: tokenWith({ sub: "1" }) }]],
    ["the claim is not text", [{ idToken: tokenWith({ organisation: ["Finance", "HR"] }) }]],
    ["the token is malformed", [{ idToken: "not-a-token" }]],
  ])("returns null when %s", async (_reason, rows) => {
    expect((await readerOver(rows).readClaim("user-1", "organisation")).data).toBeNull();
  });

  it("returns an error rather than throwing when the read fails", async () => {
    const database = {
      select: () => {
        throw new Error("offline");
      },
    } as unknown as Database;
    const result = await new DrizzleSsoClaimReader(database).readClaim("user-1", "organisation");
    expect(result.error?.code).toBe("INFRA_FAILURE");
  });
});
