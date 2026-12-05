"use client";

import { useState } from "react";
import { Bot, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogCloseButton, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/trpc/client";
import type { StepResultField } from "@/lib/step-result";

interface StepResultCardProps {
  messageId: string;
  stepName: string;
  nodeType: "auto" | "mcp";
}

const count = (fields: StepResultField[], noun: string) => `${fields.length} ${noun}${fields.length === 1 ? "" : "s"}`;

function FieldList({ fields, empty }: { fields: StepResultField[]; empty: string }) {
  if (fields.length === 0) return <p className="text-[13px] text-[#666055]">{empty}</p>;
  return (
    <dl className="space-y-3">
      {fields.map((field) => (
        <div key={field.key}>
          <dt className="text-[12px] font-medium text-[#666055]">{field.label}</dt>
          <dd className="whitespace-pre-wrap text-[13px] text-[#1c1b19]">{field.value.trim() || "—"}</dd>
          {field.citations && (
            <dd className="mt-0.5 text-[11px] text-[#666055]">
              Source:{" "}
              {field.citations.map((citation, index) => (
                <span key={`${citation.serverId}-${citation.locator}`}>
                  {index > 0 && "; "}
                  {citation.url ? (
                    <a href={citation.url} target="_blank" rel="noreferrer" className="underline">
                      {citation.title ?? citation.locator}
                    </a>
                  ) : (
                    `${citation.serverLabel}: ${citation.title ?? citation.locator}`
                  )}
                </span>
              ))}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

// What an automated or MCP step was sent and what it returned, so the person
// running the session can check the result the next step relies on. Both step
// types share it so the two look alike.
export function StepResultCard({ messageId, stepName, nodeType }: StepResultCardProps) {
  const [open, setOpen] = useState(false);
  const resultQuery = trpc.document.stepResult.useQuery({ messageId });
  const result = resultQuery.data;
  if (resultQuery.isError) return null;
  if (result && result.request.length === 0 && result.response.length === 0) return null;

  const Icon = nodeType === "auto" ? Bot : Wrench;
  const summary = result
    ? result.outcome === "failed"
      ? `${count(result.request, "input")} sent · no result`
      : `${count(result.request, "input")} sent · ${count(result.response, "field")} returned`
    : "Loading…";

  return (
    <div className="my-3 flex justify-center">
      <div
        data-testid="step-result-card"
        className="w-full max-w-sm rounded-[10px] border border-[#e7e3db] bg-white p-[12px_14px] shadow-[0_1px_3px_rgba(0,0,0,.06),0_4px_14px_rgba(0,0,0,.05)]"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-wf-primary-light text-wf-primary">
            <Icon className="h-[18px] w-[18px] stroke-[1.8]" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-[#1c1b19]">{stepName} result</p>
            <p className="text-[11px] text-[#666055]">{summary}</p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)} disabled={!result}>
            View result
          </Button>
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{stepName} result</DialogTitle>
            <DialogCloseButton />
          </DialogHeader>
          <DialogBody className="space-y-5">
            <section>
              <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#8a8478]">Sent</h3>
              <FieldList fields={result?.request ?? []} empty="No inputs were recorded for this step." />
            </section>
            <section>
              <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#8a8478]">Returned</h3>
              <FieldList
                fields={result?.response ?? []}
                empty={result?.outcome === "failed" ? "The step did not finish, so nothing came back." : "Nothing came back."}
              />
            </section>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}
