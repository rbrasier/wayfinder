import { spawn } from "node:child_process";

/**
 * Keeps a set of processes together: they start one by one and stop as a group. If
 * any of them ends unasked the rest are stopped and the result is a failure, so that
 * the platform restarts everything rather than leaving half a deployment running.
 *
 * @param {{ stopDeadlineMs: number, log: (message: string) => void }} options
 */
export const createSupervisor = ({ stopDeadlineMs, log }) => {
  /** @type {Set<import("node:child_process").ChildProcess>} */
  const running = new Set();
  let exitCode = 0;
  let stopping = false;
  /** @type {(exitCode: number) => void} */
  let finish = () => undefined;
  /** @type {Promise<number>} */
  const finished = new Promise((resolve) => {
    finish = resolve;
  });

  const finishWhenEmpty = () => {
    if (stopping && running.size === 0) finish(exitCode);
  };

  /** @param {NodeJS.Signals} signal */
  const signalAll = (signal) => {
    for (const child of running) child.kill(signal);
  };

  /** @param {string} reason */
  const stop = (reason) => {
    if (stopping) return;
    stopping = true;
    log(`stopping: ${reason}`);
    signalAll("SIGTERM");
    setTimeout(() => signalAll("SIGKILL"), stopDeadlineMs).unref();
    finishWhenEmpty();
  };

  /**
   * @param {import("node:child_process").ChildProcess} child
   * @param {string} name
   * @param {string} outcome
   */
  const onEnded = (child, name, outcome) => {
    running.delete(child);
    if (!stopping) {
      exitCode = 1;
      stop(`the ${name} ended unexpectedly (${outcome})`);
    }
    finishWhenEmpty();
  };

  /**
   * @param {string} name
   * @param {string} command
   * @param {readonly string[]} args
   * @param {import("node:child_process").SpawnOptions} options
   */
  const start = (name, command, args, options) => {
    const child = spawn(command, args, options);
    running.add(child);
    child.on("error", (error) => {
      if (child.pid === undefined) onEnded(child, name, error.message);
    });
    child.on("exit", (code, signal) => onEnded(child, name, signal ?? `code ${code}`));
    return child;
  };

  return { start, stop, finished };
};
