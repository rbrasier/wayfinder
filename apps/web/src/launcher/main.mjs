// What the `web` command runs. In a combined deployment, the default, it starts the
// backend and then the UI; with BACKEND_URL set it starts the UI alone (ADR-071 §2).
//
//   node src/launcher/main.mjs dev|start
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { planLaunch } from "./launch-plan.mjs";
import { createSupervisor } from "./supervisor.mjs";

// The backend allows itself 25 seconds to finish running turns; most platforms kill a
// container 30 seconds after asking it to stop.
const STOP_DEADLINE_MS = 28_000;

const repositoryRoot = new URL("../../../../", import.meta.url);
const webDirectory = fileURLToPath(new URL("apps/web/", repositoryRoot));
const apiDirectory = fileURLToPath(new URL("apps/api/", repositoryRoot));

/** @param {string} message */
const log = (message) => console.log(`[launcher] ${message}`);

const findFreePort = async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  await once(probe, "close");
  if (address === null || typeof address === "string") throw new Error("No free port for the backend.");
  return address.port;
};

const applyMigrations = async () => {
  const script = fileURLToPath(new URL("scripts/migrate-if-configured.sh", repositoryRoot));
  const migration = spawn(script, [], { stdio: "inherit" });
  const [code] = await once(migration, "exit");
  return code === 0;
};

// The built bundle is what a deployment has. A checkout that built only the UI, and
// `pnpm dev`, run the source instead.
/** @param {string} mode */
const backendArguments = (mode) => {
  if (mode === "dev") return ["--watch", "--watch-preserve-output", "--import", "tsx", "src/backend.ts"];
  return existsSync(`${apiDirectory}dist/backend.js`) ? ["dist/backend.js"] : ["--import", "tsx", "src/backend.ts"];
};

const mode = process.argv[2] === "dev" ? "dev" : "start";
const { problem, ui, backend } = planLaunch(process.env, {
  backendPort: await findFreePort(),
  generatedSecret: randomBytes(32).toString("hex"),
});

if (problem) {
  console.error(`[launcher] ${problem}`);
  process.exit(1);
}
if (backend && !(await applyMigrations())) process.exit(1);

const supervisor = createSupervisor({ stopDeadlineMs: STOP_DEADLINE_MS, log });
process.on("SIGTERM", () => supervisor.stop("SIGTERM"));
process.on("SIGINT", () => supervisor.stop("SIGINT"));
void supervisor.finished.then((exitCode) => process.exit(exitCode));

if (backend) {
  const child = supervisor.start("backend", process.execPath, backendArguments(mode), {
    cwd: apiDirectory,
    env: backend,
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  // Until it listens, every page would say the backend is unavailable.
  await once(child, "message");
}

// The UI-only image holds a build that serves itself, and no Next.js command.
const selfServing = existsSync(`${webDirectory}server.js`);
const port = ui.WEB_PORT || "3000";
const uiArguments = selfServing
  ? ["server.js"]
  : [createRequire(import.meta.url).resolve("next/dist/bin/next"), mode, "-p", port];
supervisor.start("UI", process.execPath, uiArguments, {
  cwd: webDirectory,
  // Containers set HOSTNAME to their own name, and server.js would listen on only that.
  env: selfServing ? { ...ui, PORT: port, HOSTNAME: "0.0.0.0" } : ui,
  stdio: "inherit",
});
