// Plain JavaScript because it runs before, and without, any build: the launcher is
// what a container starts.

// What a UI in a split deployment must not hold (ADR-071 §2).
export const BACKEND_CREDENTIALS = [
  "DATABASE_URL",
  "DATABASE_LISTEN_URL",
  "SETTINGS_ENCRYPTION_KEY",
  "BETTER_AUTH_SECRET",
  "SCHEDULER_TICK_SECRET",
  "SETUP_TOKEN",
  "N8N_WEBHOOK_SECRET",
  "MINIO_ACCESS_KEY",
  "MINIO_SECRET_KEY",
  "SMTP_PASS",
  "ENTRA_CLIENT_SECRET",
  "M365_CLIENT_SECRET",
  "LANGFUSE_SECRET_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "MISTRAL_API_KEY",
  "AWS_BEDROCK_ACCESS_KEY_ID",
  "AWS_BEDROCK_SECRET_ACCESS_KEY",
];

// The same length `createUiCallerSigner` insists on, checked here so that the process
// stops with a sentence rather than failing its first request.
const SECRET_MIN_LENGTH = 32;

/** @typedef {Record<string, string | undefined>} Environment */

/** @param {Environment} environment */
export const presentCredentials = (environment) => BACKEND_CREDENTIALS.filter((name) => environment[name]);

/**
 * @param {Environment} environment
 * @param {readonly string[]} names
 * @returns {Environment}
 */
const without = (environment, names) =>
  Object.fromEntries(Object.entries(environment).filter(([name]) => !names.includes(name)));

/** @param {string} url */
const isHttpUrl = (url) => URL.canParse(url) && ["http:", "https:"].includes(new URL(url).protocol);

/**
 * @param {Environment} environment
 * @returns {string | null}
 */
export const findSplitProblem = (environment) => {
  const credentials = presentCredentials(environment);
  if (credentials.length > 0) {
    return `BACKEND_URL is set, so this is the UI of a split deployment and must not hold the backend's credentials. Remove: ${credentials.join(", ")}.`;
  }
  if (!isHttpUrl(environment.BACKEND_URL ?? "")) {
    return "BACKEND_URL must be a full address, such as https://backend.internal:3001.";
  }
  if ((environment.UI_BACKEND_SECRET ?? "").length < SECRET_MIN_LENGTH) {
    return `UI_BACKEND_SECRET must be at least ${SECRET_MIN_LENGTH} characters and the same as on the backend. Generate one with \`openssl rand -hex 32\`.`;
  }
  return null;
};

/**
 * Decides which processes `web` runs and what each one is told.
 *
 * @param {Environment} environment
 * @param {{ backendPort: number, generatedSecret: string }} options
 * @returns {{ problem: string | null, ui: Environment, backend: Environment | null }}
 */
export const planLaunch = (environment, { backendPort, generatedSecret }) => {
  if (environment.BACKEND_URL) {
    return {
      problem: findSplitProblem(environment),
      ui: without(environment, ["WAYFINDER_COMBINED"]),
      backend: null,
    };
  }

  const link = { UI_BACKEND_SECRET: generatedSecret };
  return {
    problem: null,
    // The UI faces the internet, so it does not get what only the backend uses.
    ui: {
      ...without(environment, BACKEND_CREDENTIALS),
      ...link,
      BACKEND_URL: `http://127.0.0.1:${backendPort}`,
      WAYFINDER_COMBINED: "true",
    },
    backend: { ...environment, ...link, BACKEND_PORT: String(backendPort) },
  };
};
