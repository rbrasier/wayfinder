import type { LinkProblem } from "@wayfinder/shared";

// Outside React because the fetches that discover a problem are made by the tRPC
// client and the chat transport, neither of which is a component.
let current: LinkProblem | null = null;
const listeners = new Set<() => void>();

export const currentLinkProblem = (): LinkProblem | null => current;

export const recordLinkProblem = (problem: LinkProblem | null): void => {
  if (problem?.kind === current?.kind) return;
  current = problem;
  for (const listener of listeners) listener();
};

export const subscribeToLinkProblem = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
