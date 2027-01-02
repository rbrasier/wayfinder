"use client";

import { createTRPCReact } from "@trpc/react-query";
import type { AppRouter } from "@wayfinder/api/trpc/router";

export const trpc = createTRPCReact<AppRouter>();
