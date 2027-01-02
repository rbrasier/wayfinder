import { LINK_PROBLEM_HEADER, readLinkProblem, type LinkProblem } from "@wayfinder/shared";

const DIGEST_PREFIX = "wayfinder-link-problem:";

/**
 * Thrown when a server component cannot reach the backend. Next hides the message of
 * a server error from the browser but sends its `digest`, so the problem travels
 * there and the error page can say what is wrong.
 */
export class LinkProblemError extends Error {
  readonly digest: string;

  constructor(readonly problem: LinkProblem) {
    super(`The backend could not be used: ${problem.kind}.`);
    this.name = "LinkProblemError";
    this.digest = `${DIGEST_PREFIX}${JSON.stringify(problem)}`;
  }
}

export const linkProblemFromDigest = (digest: string | undefined): LinkProblem | null =>
  digest?.startsWith(DIGEST_PREFIX)
    ? readLinkProblem(new Headers({ [LINK_PROBLEM_HEADER]: digest.slice(DIGEST_PREFIX.length) }))
    : null;

export const linkProblemOf = (error: unknown): LinkProblem | null => {
  if (error instanceof LinkProblemError) return error.problem;
  return error instanceof Error && error.cause ? linkProblemOf(error.cause) : null;
};
