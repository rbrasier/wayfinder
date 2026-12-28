import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// Exit codes and signals belong to a whole process, so each case runs one.
const directories: string[] = [];

const run = (body: string) => {
  const directory = mkdtempSync(join(import.meta.dirname, "lifecycle-test-"));
  directories.push(directory);
  const script = join(directory, "script.ts");
  writeFileSync(script, `import { recordCrashes, stopOnSignals } from "../process-lifecycle";\n${body}`);
  const child = spawn(process.execPath, ["--import", "tsx", script], { stdio: ["ignore", "pipe", "ignore"] });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  return { child, exit: once(child, "exit"), output: () => output };
};

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const SERVER = `
  import { createServer } from "node:http";
  import { shutdownSignal } from "../lib/shutdown-signal";
  const server = createServer((request, response) => {
    response.write("open");
    shutdownSignal.addEventListener("abort", () => response.end());
  });
  stopOnSignals({ server, name: "t", onStop: () => console.log("stopped workers"), flush: async () => console.log("flushed") });
  server.listen(0, "127.0.0.1", async () => {
    const response = await fetch("http://127.0.0.1:" + server.address().port);
    console.log("streaming");
    await response.text();
  });
`;

describe("the process lifecycle", () => {
  it("ends with an event stream open, soon after SIGTERM", async () => {
    const { child, exit, output } = run(SERVER);
    while (!output().includes("streaming")) await new Promise((resolve) => setTimeout(resolve, 20));

    child.kill("SIGTERM");

    expect(await exit).toEqual([0, null]);
    expect(output()).toMatch(/stopped workers[\s\S]*flushed/);
  }, 20_000);

  it("records an uncaught exception and exits non-zero", async () => {
    const { exit, output } = run(`
      recordCrashes(async (error, source) => console.log(source, error.message));
      setInterval(() => {}, 1000);
      setTimeout(() => { throw new Error("boom"); }, 0);
    `);

    expect(await exit).toEqual([1, null]);
    expect(output()).toContain("uncaughtException boom");
  }, 20_000);

  it("exits even when recording never finishes, and survives a stray rejection", async () => {
    const { exit, output } = run(`
      recordCrashes((error, source) => { console.log(source); return new Promise(() => {}); });
      setInterval(() => {}, 1000);
      void Promise.reject(new Error("stray"));
      setTimeout(() => { throw new Error("boom"); }, 50);
    `);

    expect(await exit).toEqual([1, null]);
    expect(output()).toMatch(/unhandledRejection[\s\S]*uncaughtException/);
  }, 20_000);
});
