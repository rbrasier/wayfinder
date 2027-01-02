"use client";

import type { inferRouterOutputs } from "@trpc/server";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { AppRouter } from "@/server/router";
import { trpc } from "@/trpc/client";

export type AgentTaskView = NonNullable<inferRouterOutputs<AppRouter>["agentTask"]["current"]>;

interface AgentApprovalCardProps {
  task: AgentTaskView;
  onDecided: () => void;
}

const HEADING_CLASS = "text-[11px] font-medium text-[#666055]";

// Asks the person in the chat before anything goes to an external agent (ADR-071 §6).
// Shows the whole request, because it is what they are agreeing to.
export function AgentApprovalCard({ task, onDecided }: AgentApprovalCardProps) {
  const handlers = (message: string) => ({
    onSuccess: () => {
      toast.success(message);
      onDecided();
    },
    onError: (error: { message: string }) => toast.error(error.message),
  });
  const approve = trpc.agentTask.approve.useMutation(handlers(`Approved — sending to ${task.agentName}`));
  const decline = trpc.agentTask.decline.useMutation(handlers("Nothing was sent"));
  const isBusy = approve.isPending || decline.isPending;
  if (!task.request) return null;
  const { instruction, inputs, outputLabels } = task.request;

  return (
    <div className="my-3 flex justify-center">
      <section
        data-testid="agent-approval-card"
        aria-labelledby="agent-approval-heading"
        className="relative w-full max-w-sm rounded-[10px] border border-[#e7e3db] bg-white p-[12px_14px] shadow-[0_1px_3px_rgba(0,0,0,.06),0_4px_14px_rgba(0,0,0,.05)]"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-wf-primary-light text-wf-primary">
            <Send className="h-[18px] w-[18px] stroke-[1.8]" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 id="agent-approval-heading" className="text-[13px] font-semibold text-[#1c1b19]">
              Send this to {task.agentName}?
              <span className="ml-2 rounded-[6px] bg-[#f6e9d8] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[#8a5a1d]">
                External
              </span>
            </h3>
            <p className="mt-0.5 text-[11px] leading-snug text-[#666055]">
              This agent is run outside your organisation. Nothing is sent until you approve it.
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="What will be sent"
          className="mt-3 max-h-60 space-y-2 overflow-y-auto rounded-[8px] bg-[#faf9f7] px-3 py-2 text-[12px] text-[#1c1b19]"
        >
          <div>
            <p className={HEADING_CLASS}>Instruction</p>
            <p className="whitespace-pre-wrap break-words">{instruction}</p>
          </div>
          {inputs.map((input, index) => (
            <div key={index}>
              <p className={HEADING_CLASS}>{input.label}</p>
              <p className="whitespace-pre-wrap break-words">{input.value || "(empty)"}</p>
            </div>
          ))}
          <div>
            <p className={HEADING_CLASS}>It is asked to return</p>
            <p className="break-words">{outputLabels.join(", ")}</p>
          </div>
        </div>

        <div className="mt-3 flex gap-2">
          <Button size="sm" className="flex-1" disabled={isBusy} onClick={() => approve.mutate({ taskId: task.id })}>
            {approve.isPending ? "Sending…" : "Approve and send"}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0"
            disabled={isBusy}
            onClick={() => decline.mutate({ taskId: task.id })}
          >
            Don&apos;t send
          </Button>
        </div>
      </section>
    </div>
  );
}
