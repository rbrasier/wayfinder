"use client";

import type { AiTaskReviewer, ApproverSourceMode } from "@wayfinder/domain";
import { INVALID_OUTLINE, FieldProblemText } from "@/components/ui/field-problem";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PersonPicker } from "./person-picker";

const SELECT_CLASS = `flex h-10 w-full rounded-[9px] border border-[#e7e3db] bg-[#faf9f7] px-3 py-2 text-[13px] text-[#1c1b19] focus:border-wf-primary focus:bg-white focus:outline-hidden ${INVALID_OUTLINE}`;

type ReviewerChoice = "run_owner" | ApproverSourceMode | "user";

const reviewerChoiceOf = (reviewer: AiTaskReviewer): ReviewerChoice =>
  reviewer.mode === "approver_source" ? reviewer.approverSource : reviewer.mode;

const reviewerFor = (choice: ReviewerChoice, previous: AiTaskReviewer): AiTaskReviewer => {
  if (choice === "run_owner") return { mode: "run_owner" };
  if (choice === "user")
    return { mode: "user", userId: previous.mode === "user" ? previous.userId : "" };
  return { mode: "approver_source", approverSource: choice };
};

interface AiTaskReviewerFieldsProps {
  // What the reviewer is for, which differs between Wayfinder's AI and an agent.
  label: string;
  reviewer: AiTaskReviewer;
  onChange: (reviewer: AiTaskReviewer) => void;
  reviewerName: string | null;
  onReviewerPicked: (name: string) => void;
  problems: string[];
}

// Who deals with an AI task its performer could not settle alone.
export function AiTaskReviewerFields({
  label,
  reviewer,
  onChange,
  reviewerName,
  onReviewerPicked,
  problems,
}: AiTaskReviewerFieldsProps) {
  const choice = reviewerChoiceOf(reviewer);
  const isInvalid = problems.length > 0 ? true : undefined;

  return (
    <>
      <div className="space-y-1">
        <Label htmlFor="ai-task-reviewer">{label}</Label>
        <FieldProblemText id="ai-task-reviewer-problem" messages={problems} />
        <select
          id="ai-task-reviewer"
          className={SELECT_CLASS}
          aria-invalid={isInvalid}
          aria-describedby={isInvalid ? "ai-task-reviewer-problem" : undefined}
          value={choice}
          onChange={(event) =>
            onChange(reviewerFor(event.target.value as ReviewerChoice, reviewer))
          }
        >
          <option value="run_owner">The run&apos;s owner</option>
          <option value="first_level_supervisor">The run owner&apos;s supervisor</option>
          <option value="second_level_supervisor">
            The run owner&apos;s manager once removed
          </option>
          <option value="dynamic">A named role (from the people directory)</option>
          <option value="user">A specific person</option>
        </select>
        <p className="text-[12px] text-[#736d5f]">
          If a supervisor or role cannot be found, the run&apos;s owner reviews instead.
        </p>
      </div>

      {reviewer.mode === "approver_source" &&
        reviewer.approverSource === "dynamic" && (
          <div className="space-y-1">
            <Label htmlFor="ai-task-role">Role</Label>
            <Input
              id="ai-task-role"
              value={reviewer.roleHint ?? ""}
              onChange={(event) =>
                onChange({
                  mode: "approver_source",
                  approverSource: "dynamic",
                  roleHint: event.target.value,
                })
              }
              placeholder="e.g. Director, Parliamentary Services"
            />
          </div>
        )}

      {reviewer.mode === "user" && (
        <div className="space-y-1">
          {reviewer.userId && (
            <p className="text-[13px] text-[#1c1b19]">
              Reviewer:{" "}
              <span className="font-medium">
                {reviewerName ?? "the person chosen earlier"}
              </span>
            </p>
          )}
          <PersonPicker
            id="ai-task-reviewer-person"
            label={reviewer.userId ? "Change reviewer" : "Reviewer"}
            onPick={(person) => {
              if (!person.userId) return;
              onChange({ mode: "user", userId: person.userId });
              onReviewerPicked(person.displayName ?? person.email);
            }}
          />
          <p className="text-[12px] text-[#736d5f]">
            Only people with a Wayfinder account can review.
          </p>
        </div>
      )}
    </>
  );
}
