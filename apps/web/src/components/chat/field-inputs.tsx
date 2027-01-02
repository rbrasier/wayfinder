"use client";

import { DEFAULT_ITEM_CAP, type TemplateField } from "@wayfinder/domain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LookupValueInput } from "./lookup-value-input";

// One input per kind of output field, shared by every form that edits a step's values.

const splitMulti = (value: string): string[] =>
  value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

interface FieldInputProps {
  field: TemplateField;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}

const SELECT_CLASS =
  "flex h-10 w-full rounded-[9px] border border-[#e7e3db] bg-[#faf9f7] px-3 py-2 text-[13px] text-[#1c1b19] focus:border-wf-primary focus:bg-white focus:outline-hidden";

export function FieldInput({ field, value, error, onChange }: FieldInputProps) {
  return (
    <div className="space-y-1">
      <Label htmlFor={`field-${field.key}`}>
        {field.label}
        {field.optional && <span className="ml-1 text-[11px] text-[#666055]">(optional)</span>}
      </Label>
      <FieldControl field={field} value={value} onChange={onChange} />
      {error && <p className="text-[12px] text-[#a8324c]">{error}</p>}
    </div>
  );
}

interface GroupFieldEditorProps {
  field: TemplateField;
  items: Array<Record<string, string>>;
  onChange: (items: Array<Record<string, string>>) => void;
}

export function GroupFieldEditor({ field, items, onChange }: GroupFieldEditorProps) {
  const subFields = field.itemFields ?? [];
  const cap = field.itemCap ?? DEFAULT_ITEM_CAP;
  const atCap = items.length >= cap;

  const updateItem = (index: number, key: string, value: string) =>
    onChange(items.map((item, position) => (position === index ? { ...item, [key]: value } : item)));

  const removeItem = (index: number) =>
    onChange(items.filter((_item, position) => position !== index));

  const addItem = () => {
    if (atCap) return;
    const blank: Record<string, string> = {};
    for (const subField of subFields) blank[subField.key] = "";
    onChange([...items, blank]);
  };

  return (
    <div className="space-y-2">
      {items.length === 0 && (
        <p className="text-[12px] text-[#666055]">No items yet — add one below.</p>
      )}
      {items.map((item, index) => (
        <div
          key={index}
          className="space-y-2 rounded-[9px] border border-[#e7e3db] bg-[#faf9f7] p-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wide text-[#666055]">
              Item {index + 1}
            </span>
            <button
              type="button"
              onClick={() => removeItem(index)}
              className="text-[12px] text-[#a8324c] hover:underline"
            >
              Remove
            </button>
          </div>
          {subFields.map((subField) => (
            <FieldInput
              key={subField.key}
              field={{ ...subField, key: `${field.key}-${index}-${subField.key}` }}
              value={item[subField.key] ?? ""}
              onChange={(value) => updateItem(index, subField.key, value)}
            />
          ))}
        </div>
      ))}
      <Button type="button" variant="ghost" onClick={addItem} disabled={atCap}>
        {atCap ? `Maximum ${cap} items reached` : "+ Add item"}
      </Button>
    </div>
  );
}

function FieldControl({ field, value, onChange }: Omit<FieldInputProps, "error">) {
  if (field.type === "section") {
    const included = value === "Yes";
    return (
      <button
        id={`field-${field.key}`}
        type="button"
        role="switch"
        aria-checked={included}
        onClick={() => onChange(included ? "No" : "Yes")}
        className="flex items-center gap-2 text-[13px] text-[#5c574c]"
      >
        <span
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            included ? "bg-[#1f6b4d]" : "bg-[#dedad2]"
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
              included ? "translate-x-4" : "translate-x-0.5"
            }`}
          />
        </span>
        {included ? "Included" : "Omitted"}
      </button>
    );
  }

  if (field.type === "narrative") {
    return (
      <Textarea
        id={`field-${field.key}`}
        rows={4}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }

  if (field.type === "yesno") {
    return (
      <select
        id={`field-${field.key}`}
        className={SELECT_CLASS}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select…</option>
        <option value="Yes">Yes</option>
        <option value="No">No</option>
      </select>
    );
  }

  // A large external set is not inlined, so the operator searches the live source
  // instead of scrolling a dropdown (ADR-050 §4).
  if (field.optionsSource && !(field.options && field.options.length > 0)) {
    return (
      <LookupValueInput
        fieldKey={field.key}
        sourceName={field.optionsSource}
        multiple={field.multiple === true}
        value={value}
        onChange={onChange}
      />
    );
  }

  if (field.options && field.options.length > 0) {
    if (field.multiple) {
      const selected = new Set(splitMulti(value));
      const toggle = (option: string) => {
        const next = new Set(selected);
        if (next.has(option)) next.delete(option);
        else next.add(option);
        onChange(field.options!.filter((candidate) => next.has(candidate)).join(", "));
      };
      return (
        <div className="space-y-1.5">
          {field.options.map((option) => (
            <label key={option} className="flex items-center gap-2 text-[13px] text-[#1c1b19]">
              <input
                type="checkbox"
                checked={selected.has(option)}
                onChange={() => toggle(option)}
              />
              {option}
            </label>
          ))}
        </div>
      );
    }

    return (
      <select
        id={`field-${field.key}`}
        className={SELECT_CLASS}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select…</option>
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }

  return (
    <Input
      id={`field-${field.key}`}
      type="text"
      value={value}
      placeholder={field.type === "date" ? "DD-MM-YYYY" : undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
