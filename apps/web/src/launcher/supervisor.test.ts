import { describe, expect, it, vi } from "vitest";
import { createSupervisor } from "./supervisor.mjs";

const node = (script: string) => ({ command: process.execPath, args: ["-e", script], options: { stdio: "ignore" as const } });

const STAYS_UP = "setInterval(() => {}, 1000)";
const IGNORES_SIGTERM = "process.on('SIGTERM', () => {}); process.send('ready'); setInterval(() => {}, 1000)";

const supervise = (stopDeadlineMs = 5_000) => {
  const supervisor = createSupervisor({ stopDeadlineMs, log: vi.fn() });
  const start = (name: string, script: string, stdio: "ignore" | ["ignore", "ignore", "ignore", "ipc"] = "ignore") => {
    const { command, args } = node(script);
    return supervisor.start(name, command, args, { stdio });
  };
  return { supervisor, start };
};

const isRunning = (pid: number | undefined): boolean => {
  try {
    return process.kill(pid ?? 0, 0);
  } catch {
    return false;
  }
};

describe("createSupervisor", () => {
  it.each([
    ["crashes", "setTimeout(() => process.exit(3), 100)"],
    ["ends without an error", "setTimeout(() => process.exit(0), 100)"],
  ])("stops the other process and fails when one %s, so the platform restarts both", async (_case, script) => {
    const { supervisor, start } = supervise();
    const survivor = start("ui", STAYS_UP);
    start("backend", script);

    await expect(supervisor.finished).resolves.toBe(1);
    expect(isRunning(survivor.pid)).toBe(false);
  });

  it("succeeds once both have stopped, when asked to stop", async () => {
    const { supervisor, start } = supervise();
    const children = [start("ui", STAYS_UP), start("backend", STAYS_UP)];

    supervisor.stop("SIGTERM");

    await expect(supervisor.finished).resolves.toBe(0);
    expect(children.map(({ pid }) => isRunning(pid))).toEqual([false, false]);
  });

  it("ends a process that will not stop, after the deadline", async () => {
    const { supervisor, start } = supervise(200);
    const stubborn = start("ui", IGNORES_SIGTERM, ["ignore", "ignore", "ignore", "ipc"]);
    await new Promise((resolve) => stubborn.once("message", resolve));

    supervisor.stop("SIGTERM");

    await expect(supervisor.finished).resolves.toBe(0);
    expect(stubborn.signalCode).toBe("SIGKILL");
  });

  it("fails when a process cannot be started at all", async () => {
    const { supervisor } = supervise();
    supervisor.start("backend", "/nowhere/node", [], { stdio: "ignore" });

    await expect(supervisor.finished).resolves.toBe(1);
  });
});
