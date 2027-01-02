import "server-only";
import type { AdminViewer } from "@wayfinder/domain";
import { SESSION_COOKIE_NAMES } from "@wayfinder/shared";
import { headers } from "next/headers";
import { cache } from "react";
import { LinkProblemError, linkProblemOf } from "./link-problem-error";
import { serverBackend } from "./server-backend";

export interface PageViewer extends AdminViewer {
  // An admin is viewing as this person (ADR-059).
  readonly isSimulated: boolean;
}

export interface ServerViewer {
  // Distinguishes "never signed in" from "session no longer resolves", which the
  // layouts send to different destinations.
  readonly hasSessionCookie: boolean;
  readonly viewer: PageViewer | null;
}

const hasSessionCookie = async (): Promise<boolean> => {
  const cookies = ((await headers()).get("cookie") ?? "").split(";").map((pair) => pair.trim());
  return SESSION_COOKIE_NAMES.some((name) => cookies.some((pair) => pair.startsWith(`${name}=`)));
};

const askWhoThisIs = async (): Promise<PageViewer | null> => {
  const { client } = await serverBackend();
  try {
    const viewer = await client.user.viewer.query();
    return viewer && { ...viewer, permissions: new Set(viewer.permissions) };
  } catch (error) {
    const problem = linkProblemOf(error);
    throw problem ? new LinkProblemError(problem) : error;
  }
};

/** Who a page is being rendered for. Asked once per render, however many callers. */
export const resolveServerViewer = cache(async (): Promise<ServerViewer> => {
  if (!(await hasSessionCookie())) return { hasSessionCookie: false, viewer: null };
  return { hasSessionCookie: true, viewer: await askWhoThisIs() };
});
