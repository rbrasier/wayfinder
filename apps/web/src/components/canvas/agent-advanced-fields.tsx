"use client";

import { Label } from "@/components/ui/label";
import type { AiTaskPerformerForm } from "./automation-step-model";

interface AgentSwitchProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}

function AgentSwitch({ id, label, description, checked, onToggle }: AgentSwitchProps) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={id}>{label}</Label>
        <p className="mt-0.5 text-[12px] text-[#736d5f]">{description}</p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={onToggle}
        className={`relative mt-1 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? "bg-[#1f6b4d]" : "bg-[#dedad2]"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
            checked ? "translate-x-4" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

interface AgentAdvancedFieldsProps {
  performer: AiTaskPerformerForm;
  onChange: (next: AiTaskPerformerForm) => void;
}

// What a person is asked when an agent does the task (ADR-071 §2, §6).
export function AgentAdvancedFields({ performer, onChange }: AgentAdvancedFieldsProps) {
  const { asksBeforeSending, allowsNoResult } = performer;
  return (
    <>
      <AgentSwitch
        id="ai-task-ask-before-sending"
        label="Ask for approval before sending to an external agent"
        description={
          asksBeforeSending
            ? "A person sees exactly what will be sent, and approves it in the chat. Internal agents are not affected."
            : "Off: an external agent is sent the instruction and inputs without anyone approving it."
        }
        checked={asksBeforeSending}
        onToggle={() => onChange({ ...performer, asksBeforeSending: !asksBeforeSending })}
      />
      <AgentSwitch
        id="ai-task-allow-no-result"
        label="Allow continuing without a result"
        description={
          allowsNoResult
            ? "If the agent gives no result, the person asked may carry on without one. They must give a reason, which is recorded, and later steps get empty values."
            : "Off: if the agent gives no result, the person asked must enter one, ask the agent again or stop the run."
        }
        checked={allowsNoResult}
        onToggle={() => onChange({ ...performer, allowsNoResult: !allowsNoResult })}
      />
    </>
  );
}
