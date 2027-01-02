// Lambda has no equivalent of ECS's `secrets` block, so a function is given the ARNs of
// its secrets and reads them itself before the application looks at its environment.
// Putting the values in the function's configuration instead would show them to anyone
// who can view the function.

import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

const DATABASE_PORT = 5432;
const DATABASE_NAME = "wayfinder";

export type ReadSecret = (arn: string) => Promise<string>;

const parseEntries = (variable: string, value: string): Record<string, string> => {
  // The parser's own message quotes the text it was given, which here is the secret.
  const invalid = new Error(`The secret in ${variable} must be a JSON object of names and values.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw invalid;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw invalid;

  const entries = Object.entries(parsed);
  if (entries.some(([, entry]) => typeof entry === "object")) throw invalid;
  return Object.fromEntries(entries.map(([name, entry]) => [name, String(entry)]));
};

const databaseUrl = (host: string | undefined, value: string): string => {
  const { username, password } = parseEntries("DATABASE_SECRET_ARN", value);
  if (!host) throw new Error("DATABASE_HOST is not set.");
  if (!username || !password) {
    throw new Error("The secret in DATABASE_SECRET_ARN must hold a username and a password.");
  }
  const login = `${encodeURIComponent(username)}:${encodeURIComponent(password)}`;
  return `postgresql://${login}@${host}:${DATABASE_PORT}/${DATABASE_NAME}?sslmode=require`;
};

export const applySecrets = async (environment: NodeJS.ProcessEnv, readSecret: ReadSecret): Promise<void> => {
  const read = async (variable: string): Promise<string | null> => {
    const arn = environment[variable];
    if (!arn) return null;
    try {
      return await readSecret(arn);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Could not read the secret in ${variable}: ${reason}`, { cause: error });
    }
  };

  const [application, database, listenUrl, tickSecret, uiBackendSecret] = await Promise.all([
    read("APPLICATION_SECRET_ARN"),
    read("DATABASE_SECRET_ARN"),
    read("DATABASE_LISTEN_URL_SECRET_ARN"),
    read("SCHEDULER_TICK_SECRET_ARN"),
    read("UI_BACKEND_SECRET_ARN"),
  ]);

  const provided: Record<string, string> = {
    ...(application === null ? {} : parseEntries("APPLICATION_SECRET_ARN", application)),
    ...(database === null ? {} : { DATABASE_URL: databaseUrl(environment.DATABASE_HOST, database) }),
    ...(listenUrl === null ? {} : { DATABASE_LISTEN_URL: listenUrl }),
    ...(tickSecret === null ? {} : { SCHEDULER_TICK_SECRET: tickSecret }),
    ...(uiBackendSecret === null ? {} : { UI_BACKEND_SECRET: uiBackendSecret }),
  };
  for (const [name, value] of Object.entries(provided)) environment[name] ??= value;
};

const readFromSecretsManager = (): ReadSecret => {
  const client = new SecretsManagerClient({});
  return async (arn) => {
    const { SecretString } = await client.send(new GetSecretValueCommand({ SecretId: arn }));
    if (!SecretString) throw new Error("it has no text value");
    return SecretString;
  };
};

let loaded = false;

/** Once per execution environment. A failure is not remembered, so the next invocation tries again. */
export const loadSecrets = async (): Promise<void> => {
  if (loaded) return;
  await applySecrets(process.env, readFromSecretsManager());
  loaded = true;
};
