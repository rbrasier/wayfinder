import "server-only";
import { createDefaultBrandingConfig, toPublicBranding, type PublicBranding } from "@wayfinder/domain";
import type { LinkProblem } from "@wayfinder/shared";
import { cache } from "react";
import { linkProblemOf } from "./link-problem-error";
import { serverBackend } from "./server-backend";

export interface ServerBranding {
  readonly branding: PublicBranding;
  // Set when the backend could not be used at all, which the root layout is the
  // first to find out, being the first thing every page renders.
  readonly problem: LinkProblem | null;
}

export const loadServerBranding = cache(async (): Promise<ServerBranding> => {
  const { client } = await serverBackend();
  try {
    return { branding: await client.settings.getBranding.query(), problem: null };
  } catch (error) {
    console.error(error);
    return { branding: toPublicBranding(createDefaultBrandingConfig()), problem: linkProblemOf(error) };
  }
});
