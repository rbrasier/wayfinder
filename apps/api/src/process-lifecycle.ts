import type { Server } from "node:http";
import { closeWithin } from "./http/graceful-close.js";
import { announceShutdown } from "./lib/shutdown-signal.js";

// With the telemetry flush after it, inside the 30 seconds most platforms allow
// between SIGTERM and SIGKILL.
const CLOSE_DEADLINE_MS = 25_000;
const CRASH_LOG_DEADLINE_MS = 2_000;

export interface ProcessLifecycle {
  readonly server: Server;
  readonly name: string;
  readonly onStop: () => void;
  readonly flush: () => Promise<unknown>;
}

/** Stops the process cleanly, once, when the platform or a parent process asks. */
export const stopOnSignals = ({ server, name, onStop, flush }: ProcessLifecycle): void => {
  let stopping = false;
  const stop = async (reason: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    console.log(`[${name}] received ${reason}, shutting down`);
    onStop();
    announceShutdown();
    await closeWithin(server, CLOSE_DEADLINE_MS);
    await flush();
    process.exit(0);
  };

  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));
  // Only a child started with a message channel gets this: its parent has gone.
  process.on("disconnect", () => void stop("loss of its parent process"));
};

export type LogFailure = (error: Error, source: string) => Promise<unknown>;

const toError = (reason: unknown): Error => (reason instanceof Error ? reason : new Error(String(reason)));

/**
 * After an uncaught exception the process may be in any state, so it is recorded and
 * the process ends; the platform starts another. An unhandled rejection is recorded
 * only, as before the backend moved here: ending every open turn because one
 * background promise failed would be worse than the failure.
 */
export const recordCrashes = (logFailure: LogFailure): void => {
  process.on("uncaughtException", (reason) => {
    console.error(reason);
    const deadline = new Promise((resolve) => setTimeout(resolve, CRASH_LOG_DEADLINE_MS));
    const logged = logFailure(toError(reason), "uncaughtException").catch(() => undefined);
    void Promise.race([logged, deadline]).then(() => process.exit(1));
  });
  process.on("unhandledRejection", (reason) => {
    console.error(reason);
    void logFailure(toError(reason), "unhandledRejection").catch(() => undefined);
  });
};
