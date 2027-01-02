"use client";

import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { currentLinkProblem, subscribeToLinkProblem } from "@/lib/link-problem-store";
import { linkProblemCopy } from "./link-problem-copy";

const noProblemOnServer = () => null;

// Never reloads by itself: the user may have typed something they have not sent.
export function LinkProblemNotice() {
  const problem = useSyncExternalStore(subscribeToLinkProblem, currentLinkProblem, noProblemOnServer);
  if (!problem) return null;

  const { title, detail, action } = linkProblemCopy(problem);
  return (
    <div
      role="alert"
      data-testid="link-problem-notice"
      className="flex shrink-0 flex-wrap items-center justify-center gap-3 border-b bg-white px-4 py-2 text-sm"
    >
      <span>
        <strong>{title}.</strong> {detail}
      </span>
      {action && (
        <Button size="sm" onClick={() => window.location.reload()}>
          {action}
        </Button>
      )}
    </div>
  );
}
