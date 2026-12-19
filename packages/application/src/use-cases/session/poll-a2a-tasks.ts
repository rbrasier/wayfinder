import { ok, type IA2aTaskClient, type PendingA2aTaskSource, type Result } from "@wayfinder/domain";

export interface A2aStepResult {
  sessionId: string;
  correlationId: string;
  nodeId: string;
  status: "completed" | "failed";
  data: Record<string, unknown>;
  message?: string;
}

export interface PollA2aTasksDeps {
  source: PendingA2aTaskSource;
  client: IA2aTaskClient;
  // Applies a finished task's result to its step (recorded once, by correlation id).
  apply: (result: A2aStepResult) => Promise<void>;
  now: () => Date;
}

export interface PollA2aTasksOutput {
  checked: number;
  finished: number;
  // Tasks whose agent could not be asked this time; they are asked again next poll.
  unreachable: number;
}

// Asks after each pending A2A task (GetTask / tasks/get) and applies the ones
// that finished. A task past its step's deadline is cancelled and the step
// fails, so a silent agent cannot hold a session forever. Each poll takes the
// tasks asked about least recently, so long-running tasks cannot crowd out new ones.
export class PollA2aTasks {
  constructor(private readonly deps: PollA2aTasksDeps) {}

  async execute(input: { limit: number }): Promise<Result<PollA2aTasksOutput>> {
    const pending = await this.deps.source.listPendingA2aTasks(input.limit);
    if (pending.error) return pending;

    const output: PollA2aTasksOutput = { checked: 0, finished: 0, unreachable: 0 };
    for (const entry of pending.data) {
      output.checked += 1;
      const base = { sessionId: entry.sessionId, correlationId: entry.correlationId, nodeId: entry.nodeId };

      const polled = await this.deps.client.getTask(entry.task);
      if (!polled.error && polled.data.status !== "running") {
        await this.deps.apply({ ...base, status: polled.data.status, data: polled.data.data, message: polled.data.message });
        output.finished += 1;
        continue;
      }
      if (polled.error) output.unreachable += 1;

      const now = this.deps.now();
      if (now.getTime() > Date.parse(entry.task.deadlineAt)) {
        await this.deps.client.cancelTask(entry.task);
        await this.deps.apply({ ...base, status: "failed", data: {}, message: "the agent did not finish within the step's wait limit" });
        output.finished += 1;
        continue;
      }
      // Best effort: a missed mark only means this task is asked about first again.
      await this.deps.source.markA2aTaskPolled(entry.sessionId, entry.correlationId, now.toISOString());
    }
    return ok(output);
  }
}
