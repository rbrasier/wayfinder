import type { AiTaskReviewer, IReportingLineResolver } from "@wayfinder/domain";

// Who reviews an AI task, or helps its agent. Never resolves to nobody: a
// supervisor or position that cannot be found falls back to the run owner, who is
// accountable for the run anyway.
export const resolveTaskReviewer = async (
  reportingLines: IReportingLineResolver,
  reviewer: AiTaskReviewer,
  runOwnerId: string,
): Promise<string> => {
  if (reviewer.mode === "run_owner") return runOwnerId;
  if (reviewer.mode === "user") return reviewer.userId;

  if (reviewer.approverSource === "dynamic") {
    const holders = await reportingLines.findPositionHolder({ role: reviewer.roleHint });
    if (holders.error) return runOwnerId;
    const withAccount = holders.data.filter((person) => person.userId);
    return withAccount.length === 1 ? withAccount[0]!.userId! : runOwnerId;
  }

  const level: 1 | 2 = reviewer.approverSource === "second_level_supervisor" ? 2 : 1;
  const suggestion = await reportingLines.suggest({ level, userId: runOwnerId });
  if (suggestion.error || "unresolved" in suggestion.data) return runOwnerId;
  return suggestion.data.suggestedApproverUserId;
};
