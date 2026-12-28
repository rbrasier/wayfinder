import "server-only";
import { createHydrationHelpers } from "@trpc/react-query/rsc";
import { cache } from "react";
import { createQueryClient } from "@/lib/query-client";
import { appRouter, type AppRouter } from "@wayfinder/api/trpc/router";
import { createCallerFactory } from "@wayfinder/api/trpc/trpc";
import { createServerTrpcContext } from "@/lib/server-context";

export const getQueryClient = cache(createQueryClient);

const createCaller = createCallerFactory(appRouter);

export const createServerHelpers = async () => {
  const context = await createServerTrpcContext();
  const caller = createCaller(context);
  return createHydrationHelpers<AppRouter>(caller, getQueryClient);
};
