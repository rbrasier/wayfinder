"use client";

import type { LinkProblem } from "@wayfinder/shared";
import { Button } from "@/components/ui/button";
import { linkProblemCopy } from "./link-problem-copy";

/** Shown in place of a page when the server could not reach the backend to build it. */
export function LinkProblemPage({ problem }: { problem: LinkProblem }) {
  const { title, detail, action } = linkProblemCopy(problem);
  return (
    <main
      data-testid="link-problem-page"
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-8 text-center"
    >
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{detail}</p>
      <Button onClick={() => window.location.reload()}>{action ?? "Try again"}</Button>
    </main>
  );
}
