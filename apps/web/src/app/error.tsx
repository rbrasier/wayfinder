"use client";

import { useEffect } from "react";
import { LinkProblemPage } from "@/components/layout/link-problem-page";
import { Button } from "@/components/ui/button";
import { linkProblemFromDigest } from "@/lib/link-problem-error";

interface ErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function AppError({ error, reset }: ErrorProps) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const problem = linkProblemFromDigest(error.digest);
  if (problem) return <LinkProblemPage problem={problem} />;

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <p className="text-lg font-semibold">Something went wrong</p>
      <p className="max-w-sm text-sm text-muted-foreground">{error.message}</p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
