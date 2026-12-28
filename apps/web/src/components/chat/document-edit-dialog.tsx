"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { trpc } from "@/trpc/client";
import { FieldInput, GroupFieldEditor } from "./field-inputs";

interface DocumentEditDialogProps {
  open: boolean;
  messageId: string;
  // Heading shown in the dialog. Defaults to the document wording; a structured
  // record passes "Edit record" (ADR-038 §4).
  title?: string;
  onClose: () => void;
  onSaved: () => void;
}

export function DocumentEditDialog({
  open,
  messageId,
  title = "Edit document fields",
  onClose,
  onSaved,
}: DocumentEditDialogProps) {
  const fieldsQuery = trpc.document.getFields.useQuery({ messageId }, { enabled: open });
  const updateMutation = trpc.document.updateFields.useMutation();

  const [values, setValues] = useState<Record<string, string>>({});
  const [groupItems, setGroupItems] = useState<Record<string, Array<Record<string, string>>>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Re-seed the form whenever fresh field values arrive for an opened dialog.
  useEffect(() => {
    if (!open || !fieldsQuery.data) return;
    const seeded: Record<string, string> = {};
    const seededGroups: Record<string, Array<Record<string, string>>> = {};
    for (const field of fieldsQuery.data.fields) {
      seeded[field.key] = field.value;
      if (field.type === "group") seededGroups[field.key] = field.items ?? [];
    }
    setValues(seeded);
    setGroupItems(seededGroups);
    setFieldErrors({});
  }, [open, fieldsQuery.data]);

  const setValue = (key: string, value: string) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const setItems = (key: string, items: Array<Record<string, string>>) =>
    setGroupItems((prev) => ({ ...prev, [key]: items }));

  const handleSave = async () => {
    setFieldErrors({});
    const result = await updateMutation.mutateAsync({ messageId, values, groupItems });
    if (!result.ok) {
      // A group can raise several errors (one per bad item), all keyed to the
      // group field — accumulate them so none is lost.
      const next: Record<string, string> = {};
      for (const error of result.fieldErrors ?? []) {
        next[error.key] = next[error.key] ? `${next[error.key]} · ${error.message}` : error.message;
      }
      setFieldErrors(next);
      toast.error("Some fields need fixing.");
      return;
    }
    toast.success("Document updated");
    onSaved();
    onClose();
  };

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) onClose();
  };

  const data = fieldsQuery.data;
  const isEditable = data?.editable ?? false;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogCloseButton />
        </DialogHeader>

        <DialogBody className="max-h-[60vh] overflow-y-auto">
          {fieldsQuery.isLoading ? (
            <p className="text-[13px] text-[#666055]">Loading fields…</p>
          ) : !data ? (
            <p className="text-[13px] text-[#a8324c]">Could not load document fields.</p>
          ) : !isEditable ? (
            <p className="rounded-[9px] border border-[#e6d0ab] bg-[#f6e9d8] px-3 py-2 text-[12px] text-[#8a5a1d]">
              {data.reason ?? "This document can no longer be edited."}
            </p>
          ) : (
            data.fields.map((field) =>
              field.type === "group" ? (
                <div key={field.key} className="space-y-1.5">
                  <Label>{field.label}</Label>
                  <GroupFieldEditor
                    field={field}
                    items={groupItems[field.key] ?? []}
                    onChange={(items) => setItems(field.key, items)}
                  />
                  {fieldErrors[field.key] && (
                    <p className="text-[12px] text-[#a8324c]">{fieldErrors[field.key]}</p>
                  )}
                </div>
              ) : (
                <FieldInput
                  key={field.key}
                  field={field}
                  value={values[field.key] ?? ""}
                  error={fieldErrors[field.key]}
                  onChange={(value) => setValue(field.key, value)}
                />
              ),
            )
          )}
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            disabled={!isEditable || updateMutation.isPending}
          >
            {updateMutation.isPending ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
