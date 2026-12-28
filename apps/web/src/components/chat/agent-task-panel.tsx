"use client";

import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { AppRouter } from "@/server/router";
import { trpc } from "@/trpc/client";
import { AgentResultForm } from "./agent-result-form";
import { ChatComposer } from "./chat-composer";

type AgentTaskView = NonNullable<inferRouterOutputs<AppRouter>["agentTask"]["current"]>;

interface AgentTaskPanelProps {
  sessionId: string;
  task: AgentTaskView;
  onChanged: () => void;
  // The person has nothing more to do here, so the access they had may be over.
  onFinished: () => void;
}

// Takes the composer's place for the person an agent's task needs (ADR-071 §6):
// what they type goes to the agent as a reply, or becomes the step's result.
export function AgentTaskPanel({ sessionId, task, onChanged, onFinished }: AgentTaskPanelProps) {
  const [text, setText] = useState("");
  const [confirming, setConfirming] = useState<"retry" | "stop" | null>(null);
  const isReply = task.state === "needs_reply";
  const onError = (error: { message: string }) => toast.error(error.message);

  const reply = trpc.agentTask.reply.useMutation({
    onSuccess: () => {
      setText("");
      toast.success(`Sent to ${task.agentName}`);
      onChanged();
    },
    onError,
  });
  const draft = trpc.agentTask.draftResult.useMutation({
    onSuccess: () => {
      setText("");
      onChanged();
    },
    onError,
  });
  const confirm = trpc.agentTask.confirmResult.useMutation({
    onSuccess: () => {
      toast.success("Result saved — the flow carries on");
      onFinished();
    },
    onError,
  });
  const retry = trpc.agentTask.retry.useMutation({
    onSuccess: () => {
      toast.success(`Asked ${task.agentName} again`);
      onFinished();
    },
    onError,
  });
  const stop = trpc.agentTask.stop.useMutation({
    onSuccess: () => {
      toast.success("Run stopped");
      onFinished();
    },
    onError,
  });
  const isBusy = [reply, draft, confirm, retry, stop].some((mutation) => mutation.isPending);

  const submit = () => {
    if (!text.trim() || isBusy) return;
    if (isReply) reply.mutate({ taskId: task.id, text });
    else draft.mutate({ taskId: task.id, text });
  };

  return (
    <div>
      <section
        data-testid="agent-task-panel"
        aria-labelledby="agent-task-heading"
        className="mx-auto max-h-[50vh] max-w-[760px] space-y-3 overflow-y-auto rounded-[12px] border border-[#e7e3db] bg-white p-4"
      >
        <div className="space-y-1">
          <h3 id="agent-task-heading" className="text-[14px] font-semibold text-[#1c1b19]">
            {isReply ? `${task.agentName} has a question` : `${task.agentName} could not finish this task`}
            {task.classification === "external" && (
              <span className="ml-2 rounded-[6px] bg-[#f6e9d8] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[#8a5a1d]">
                External
              </span>
            )}
          </h3>
          {!isReply && task.failureReason && <p className="text-[12.5px] text-[#5c574c]">{task.failureReason}</p>}
          <p className="text-[12.5px] text-[#5c574c]">
            {isReply
              ? `Your reply is sent to ${task.agentName} exactly as you type it.`
              : task.draftResult
                ? "Check the fields below, then save them as the result. To start again, type the result again."
                : "Type the result below. Wayfinder fills in the fields for you to check before anything is saved."}
          </p>
        </div>

        {task.exchange.length > 0 && (
          <ol className="space-y-2" aria-label={`Messages with ${task.agentName}`}>
            {task.exchange.map((entry, index) => (
              <li key={index} className="rounded-[9px] bg-[#faf9f7] px-3 py-2 text-[13px] text-[#1c1b19]">
                <span className="font-medium">{entry.from === "agent" ? task.agentName : "Reply"}: </span>
                <span className="whitespace-pre-wrap">{entry.text}</span>
              </li>
            ))}
          </ol>
        )}

        {!isReply && task.draftResult && (
          <AgentResultForm
            // A new draft replaces whatever was being edited.
            key={JSON.stringify(task.draftResult)}
            fields={task.fields}
            draft={task.draftResult}
            isSaving={isBusy}
            onConfirm={(values) => confirm.mutate({ taskId: task.id, values })}
          />
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {confirming === null ? (
            <>
              <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => setConfirming("retry")}>
                Ask the agent again
              </Button>
              <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => setConfirming("stop")}>
                Stop the run
              </Button>
            </>
          ) : (
            <>
              <p className="mr-auto text-[12.5px] text-[#5c574c]">
                {confirming === "retry"
                  ? "The agent may act on both requests. Ask again?"
                  : "This ends the run and cannot be undone."}
              </p>
              <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant={confirming === "stop" ? "destructive" : "default"}
                disabled={isBusy}
                onClick={() => (confirming === "retry" ? retry : stop).mutate({ taskId: task.id })}
              >
                {confirming === "retry" ? "Ask again" : "Stop the run"}
              </Button>
            </>
          )}
        </div>
      </section>

      <ChatComposer
        sessionId={sessionId}
        value={text}
        onChange={setText}
        onSubmit={submit}
        disabled={isBusy}
        allowsAttachments={false}
        placeholder={isReply ? `Reply to ${task.agentName}…` : "Type the result…"}
      />
    </div>
  );
}
