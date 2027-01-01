"use client";

import { useState } from "react";
import { toast } from "sonner";
import { allowsNoAgentResult } from "@wayfinder/domain";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/trpc/client";
import type { AgentTaskView } from "./agent-approval-card";
import { AgentResultForm } from "./agent-result-form";
import { ChatComposer } from "./chat-composer";

interface AgentTaskPanelProps {
  sessionId: string;
  task: AgentTaskView;
  // The step's own settings, which say whether it may go on with no result.
  stepConfig: Parameters<typeof allowsNoAgentResult>[0];
  onChanged: () => void;
  // The person has nothing more to do here, so the access they had may be over.
  onFinished: () => void;
}

type ConfirmableAction = "retry" | "stop" | "no-result";

const ACTION_LABELS: Record<ConfirmableAction, string> = {
  retry: "Ask the agent",
  stop: "Stop the run",
  "no-result": "Continue without a result",
};

// Takes the composer's place for the person an agent's task needs (ADR-071 §6):
// what they type goes to the agent as a reply, or becomes the step's result.
export function AgentTaskPanel({ sessionId, task, stepConfig, onChanged, onFinished }: AgentTaskPanelProps) {
  const [text, setText] = useState("");
  const [confirming, setConfirming] = useState<ConfirmableAction | null>(null);
  const [reason, setReason] = useState("");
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
  const continueWithout = trpc.agentTask.continueWithoutResult.useMutation({
    onSuccess: () => {
      toast.success("Recorded — the flow carries on without a result");
      onFinished();
    },
    onError,
  });
  const isBusy = [reply, draft, confirm, retry, stop, continueWithout].some((mutation) => mutation.isPending);

  const confirmation: Record<ConfirmableAction, string> = {
    retry: task.wasSent
      ? "The agent may act on both requests. Ask again?"
      : "The agent has not been sent this request. Ask it now?",
    stop: "This ends the run and cannot be undone.",
    "no-result": "Your reason is recorded, and later steps get empty values.",
  };
  const act = (action: ConfirmableAction) => {
    if (action === "no-result") return continueWithout.mutate({ taskId: task.id, reason });
    return (action === "retry" ? retry : stop).mutate({ taskId: task.id });
  };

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
            {isReply ? `${task.agentName} has a question` : "This step needs a result from you"}
            {isReply && task.classification === "external" && (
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

        {confirming === "no-result" && (
          <div className="space-y-1.5">
            <Label htmlFor="agent-no-result-reason">Why is there no result?</Label>
            <Textarea
              id="agent-no-result-reason"
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {confirming === null ? (
            <>
              {!isReply && allowsNoAgentResult(stepConfig) && (
                <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => setConfirming("no-result")}>
                  Continue without a result
                </Button>
              )}
              <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => setConfirming("retry")}>
                {task.wasSent ? "Ask the agent again" : "Ask the agent"}
              </Button>
              <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => setConfirming("stop")}>
                Stop the run
              </Button>
            </>
          ) : (
            <>
              <p className="mr-auto text-[12.5px] text-[#5c574c]">{confirmation[confirming]}</p>
              <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant={confirming === "stop" ? "destructive" : "default"}
                disabled={isBusy || (confirming === "no-result" && !reason.trim())}
                onClick={() => act(confirming)}
              >
                {ACTION_LABELS[confirming]}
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
