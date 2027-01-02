import { describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { applySecrets } from "./secrets";

const secrets: Record<string, string> = {
  "arn:app": JSON.stringify({ BETTER_AUTH_SECRET: "auth", SETTINGS_ENCRYPTION_KEY: "key", OPENAI_API_KEY: "sk" }),
  "arn:db": JSON.stringify({ username: "way@finder", password: "p/a:s#s%?@" }),
  "arn:listen": "postgresql://direct/wayfinder",
  "arn:tick": "tick-secret",
  "arn:link": "ui-backend-secret",
};

const readSecret = async (arn: string): Promise<string> => {
  const value = secrets[arn];
  if (value === undefined) throw new Error("AccessDeniedException");
  return value;
};

describe("applySecrets", () => {
  it("gives the application each entry of its secret, and each single-value secret under its own name", async () => {
    const environment: NodeJS.ProcessEnv = {
      APPLICATION_SECRET_ARN: "arn:app",
      DATABASE_LISTEN_URL_SECRET_ARN: "arn:listen",
      SCHEDULER_TICK_SECRET_ARN: "arn:tick",
      UI_BACKEND_SECRET_ARN: "arn:link",
    };

    await applySecrets(environment, readSecret);

    expect(environment).toMatchObject({
      BETTER_AUTH_SECRET: "auth",
      SETTINGS_ENCRYPTION_KEY: "key",
      OPENAI_API_KEY: "sk",
      DATABASE_LISTEN_URL: "postgresql://direct/wayfinder",
      SCHEDULER_TICK_SECRET: "tick-secret",
      UI_BACKEND_SECRET: "ui-backend-secret",
    });
  });

  it("builds a database address the driver reads the login back from, whatever the password holds", async () => {
    const environment: NodeJS.ProcessEnv = {
      DATABASE_SECRET_ARN: "arn:db",
      DATABASE_HOST: "proxy.example.com",
    };

    await applySecrets(environment, readSecret);

    const { options } = postgres(environment.DATABASE_URL ?? "");
    expect(options).toMatchObject({
      host: ["proxy.example.com"],
      port: [5432],
      database: "wayfinder",
      user: "way@finder",
      pass: "p/a:s#s%?@",
      ssl: "require",
    });
  });

  it("leaves a variable that is set on the function itself alone", async () => {
    const environment: NodeJS.ProcessEnv = { APPLICATION_SECRET_ARN: "arn:app", OPENAI_API_KEY: "from-function" };

    await applySecrets(environment, readSecret);

    expect(environment.OPENAI_API_KEY).toBe("from-function");
  });

  it("reads nothing when no secret is configured", async () => {
    const read = vi.fn(readSecret);

    await applySecrets({}, read);

    expect(read).not.toHaveBeenCalled();
  });

  it("names the secret it could not read", async () => {
    await expect(applySecrets({ SCHEDULER_TICK_SECRET_ARN: "arn:missing" }, readSecret)).rejects.toThrow(
      /SCHEDULER_TICK_SECRET_ARN.*AccessDeniedException/,
    );
  });

  it.each([
    ["not JSON", "hunter2"],
    ["not an object", '["hunter2"]'],
    ["a nested value", '{"BETTER_AUTH_SECRET":{"value":"hunter2"}}'],
  ])("refuses an application secret that is %s, without printing it", async (_case, value) => {
    const error = await applySecrets({ APPLICATION_SECRET_ARN: "arn:x" }, async () => value).catch(
      (reason: Error) => reason,
    );

    expect((error as Error).message).toMatch(/APPLICATION_SECRET_ARN/);
    expect((error as Error).message).not.toContain("hunter2");
  });

  it("refuses a database secret with no login", async () => {
    await expect(
      applySecrets({ DATABASE_SECRET_ARN: "arn:x", DATABASE_HOST: "h" }, async () => '{"url":"postgresql://x"}'),
    ).rejects.toThrow(/DATABASE_SECRET_ARN.*username.*password/);
  });
});
