"use client";

import { useState } from "react";
import { INVALID_OUTLINE, FieldProblemText } from "@/components/ui/field-problem";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/trpc/client";
import {
  timeLimitMinutesFrom,
  timeLimitParts,
  withAiTaskPerformer,
  type AiTaskForm,
  type AiTaskPerformerForm,
  type TimeLimitUnit,
} from "./automation-step-model";

const SELECT_CLASS = `flex h-10 w-full rounded-[9px] border border-[#e7e3db] bg-[#faf9f7] px-3 py-2 text-[13px] text-[#1c1b19] focus:border-wf-primary focus:bg-white focus:outline-hidden ${INVALID_OUTLINE}`;

interface AiTaskPerformerFieldsProps {
  form: AiTaskForm;
  onChange: (next: AiTaskForm) => void;
  problems: string[];
}

// Who does the task: Wayfinder's AI, or an agent an admin has registered (ADR-071
// §1). Offered only where there is an agent to pick, or one is already named.
export function AiTaskPerformerFields({ form, onChange, problems }: AiTaskPerformerFieldsProps) {
  const agentsQuery = trpc.agent.listForAuthors.useQuery();
  const agentsFlag = trpc.featureFlag.isEnabledForMe.useQuery({ key: "a2a_agents" });
  const agents = agentsQuery.data ?? [];
  const { performer } = form;
  // Held here rather than worked out from the minutes, or typing 60 minutes would
  // turn into 1 hour under the author's cursor.
  const [unit, setUnit] = useState<TimeLimitUnit>(() => timeLimitParts(performer.timeLimitMinutes).unit);
  const usesAgent = performer.kind === "agent";
  if (agents.length === 0 && !usesAgent) return null;

  const selected = agents.find((agent) => agent.id === performer.agentId);
  const isUnavailable = performer.agentId !== "" && !selected && agentsQuery.isSuccess;
  const isInvalid = problems.length > 0 ? true : undefined;
  const amount = performer.timeLimitMinutes / timeLimitMinutesFrom(1, unit);
  const setPerformer = (patch: Partial<AiTaskPerformerForm>) =>
    onChange({ ...form, performer: { ...performer, ...patch } });

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="ai-task-performer">Who does this task</Label>
        <select
          id="ai-task-performer"
          className={SELECT_CLASS}
          value={performer.kind}
          onChange={(event) => onChange(withAiTaskPerformer(form, event.target.value as AiTaskPerformerForm["kind"]))}
        >
          <option value="wayfinder">Wayfinder&apos;s AI</option>
          <option value="agent">An agent</option>
        </select>
      </div>

      {usesAgent && agentsFlag.data === false && (
        <p className="rounded-[9px] bg-[#fdf3e3] px-3 py-2 text-[12.5px] text-[#7a4b0c]">
          Agents are not available to you. An administrator may have switched them off. Choose
          Wayfinder&apos;s AI to save this step.
        </p>
      )}

      {usesAgent && (
        <>
          <div className="space-y-1">
            <Label htmlFor="ai-task-agent">Agent</Label>
            <FieldProblemText id="ai-task-performer-problem" messages={problems} />
            <select
              id="ai-task-agent"
              className={SELECT_CLASS}
              aria-invalid={isInvalid}
              aria-describedby={isInvalid ? "ai-task-performer-problem" : undefined}
              value={performer.agentId}
              onChange={(event) => setPerformer({ agentId: event.target.value })}
            >
              <option value="">Choose an agent…</option>
              {isUnavailable && <option value={performer.agentId}>An agent that is no longer available</option>}
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.label}
                  {agent.classification === "external" ? " (external)" : ""}
                </option>
              ))}
            </select>
            {selected?.description && <p className="text-[12px] text-[#736d5f]">{selected.description}</p>}
          </div>

          {selected?.classification === "external" && (
            <p className="rounded-[9px] bg-[#fdf3e3] px-3 py-2 text-[12.5px] text-[#7a4b0c]">
              <span className="mr-2 rounded-[6px] bg-[#f6e9d8] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[#8a5a1d]">
                External
              </span>
              This agent is run outside your organisation. The instruction and the inputs you pick
              are sent to it{performer.asksBeforeSending ? ", once a person has approved it." : " without asking anyone first."}
            </p>
          )}

          <div className="space-y-1">
            <Label htmlFor="ai-task-time-limit">Time limit</Label>
            <div className="flex gap-2">
              <Input
                id="ai-task-time-limit"
                type="number"
                min={1}
                className={`w-28 ${INVALID_OUTLINE}`}
                value={amount}
                onChange={(event) =>
                  setPerformer({ timeLimitMinutes: timeLimitMinutesFrom(Number(event.target.value), unit) })
                }
              />
              <select
                aria-label="Time limit unit"
                className={`${SELECT_CLASS} w-32`}
                value={unit}
                onChange={(event) => {
                  const next = event.target.value as TimeLimitUnit;
                  setUnit(next);
                  setPerformer({ timeLimitMinutes: timeLimitMinutesFrom(amount, next) });
                }}
              >
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
                <option value="days">days</option>
              </select>
            </div>
            <p className="text-[12px] text-[#736d5f]">
              Up to 7 days. If the agent has not answered by then, the person named below is asked
              for the result. Time spent waiting for a person does not count.
            </p>
          </div>

          <p className="text-[12px] text-[#736d5f]">Test runs call the real agent too.</p>
        </>
      )}
    </div>
  );
}
