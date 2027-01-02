"use client";

import { useState } from "react";
import { validateAgentFieldValues, type AgentFieldValues, type TemplateField } from "@wayfinder/domain";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { FieldInput, GroupFieldEditor } from "./field-inputs";

interface AgentResultFormProps {
  fields: TemplateField[];
  draft: AgentFieldValues;
  isSaving: boolean;
  onConfirm: (values: AgentFieldValues) => void;
}

// The step's output fields, filled in from what a person typed, for them to check
// and correct before they become the result (ADR-071 §6).
export function AgentResultForm({ fields, draft, isSaving, onConfirm }: AgentResultFormProps) {
  const [values, setValues] = useState<AgentFieldValues>(draft);
  const problems = validateAgentFieldValues(fields, values);
  const setValue = (key: string, value: AgentFieldValues[string]) =>
    setValues((current) => ({ ...current, [key]: value }));

  return (
    <div className="space-y-3 rounded-[9px] border border-[#e7e3db] p-3">
      {fields.map((field) => {
        const value = values[field.key];
        if (field.type === "group") {
          return (
            <div key={field.key} className="space-y-1.5">
              <Label>{field.label}</Label>
              <GroupFieldEditor
                field={field}
                items={Array.isArray(value) ? value : []}
                onChange={(items) => setValue(field.key, items)}
              />
            </div>
          );
        }
        return (
          <FieldInput
            key={field.key}
            field={field}
            value={typeof value === "string" ? value : ""}
            onChange={(next) => setValue(field.key, next)}
          />
        );
      })}
      {problems.length > 0 && (
        <ul role="status" className="space-y-0.5 text-[12px] text-[#a8324c]">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Button size="sm" disabled={isSaving || problems.length > 0} onClick={() => onConfirm(values)}>
          {isSaving ? "Saving…" : "Save as the result"}
        </Button>
      </div>
    </div>
  );
}
