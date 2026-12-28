import "server-only";
import { createHydrationHelpers } from "@trpc/react-query/rsc";
import { cache } from "react";
import type { AppRouter } from "@wayfinder/api/trpc/router";
import { createQueryClient } from "@/lib/query-client";
import { serverBackend } from "@/lib/server-backend";

export const getQueryClient = cache(createQueryClient);

export const createServerHelpers = async () => {
  const { caller } = await serverBackend();
  return createHydrationHelpers<AppRouter>(caller, getQueryClient);
};
