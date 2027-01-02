import { createUiCallerSigner, type UiCallerSigner } from "@wayfinder/shared/ui-caller-token";

export interface BackendConnection {
  readonly backendUrl: string;
  readonly signCaller: UiCallerSigner;
  readonly forwardsInternalRoutes: boolean;
}

/**
 * Where the backend is and how to prove to it that a Wayfinder UI is calling. Set by
 * the operator in a split deployment and by the launcher in a combined one, so the
 * rest of the UI cannot tell them apart (ADR-071 §2).
 */
export const readBackendConnection = (environment: Record<string, string | undefined>): BackendConnection => {
  const { BACKEND_URL, UI_BACKEND_SECRET, WAYFINDER_COMBINED } = environment;
  if (!BACKEND_URL) {
    throw new Error("BACKEND_URL is not set. Start the UI with `pnpm start` or `pnpm dev`, which start the backend too.");
  }
  if (!UI_BACKEND_SECRET) throw new Error("UI_BACKEND_SECRET is not set.");
  return {
    backendUrl: BACKEND_URL,
    signCaller: createUiCallerSigner(UI_BACKEND_SECRET),
    // The scheduler in the `api` container calls back through the UI in a combined
    // deployment. In a split one it calls itself, and nothing outside should.
    forwardsInternalRoutes: WAYFINDER_COMBINED === "true",
  };
};

let connection: BackendConnection | null = null;

// Read on first use, not on import: `next build` loads every module with neither set.
export const backendConnection = (): BackendConnection => (connection ??= readBackendConnection(process.env));
