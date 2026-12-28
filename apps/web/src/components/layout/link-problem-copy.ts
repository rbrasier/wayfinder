import type { LinkProblem } from "@wayfinder/shared";

export interface LinkProblemCopy {
  readonly title: string;
  readonly detail: string;
  // The label of the button that reloads the page, when doing so could help.
  readonly action: string | null;
}

export const linkProblemCopy = (problem: LinkProblem): LinkProblemCopy => {
  if (problem.kind === "browser-outdated") {
    return {
      title: "Wayfinder has been updated",
      detail: "This page is from an earlier version. Copy any text you haven't sent before you refresh.",
      action: "Refresh to continue",
    };
  }
  if (problem.kind === "contract-mismatch") {
    return {
      title: "Versions don't match",
      detail: `An upgrade may still be in progress. If this doesn't clear, tell your administrator: UI ${problem.uiContract}, backend ${problem.backendContract}.`,
      action: null,
    };
  }
  if (problem.kind === "caller-refused") {
    return {
      title: "Backend refused the connection",
      detail:
        "Tell your administrator: UI_BACKEND_SECRET must be the same on the UI and the backend, and their clocks must agree.",
      action: null,
    };
  }
  return {
    title: "Backend unavailable",
    detail: "Wayfinder can't reach its backend right now. Your saved work isn't affected.",
    action: "Try again",
  };
};
