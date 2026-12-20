// Starts work the caller must not wait for and makes sure a failure is reported
// rather than lost as an unhandled rejection. Wayfinder's web tier is a
// long-running Node process, so the work runs to completion after the request
// that started it has returned.
export const runInBackground = (work: () => Promise<unknown>, report: (error: Error) => void): void => {
  const toError = (cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause)));
  try {
    work().catch((cause: unknown) => report(toError(cause)));
  } catch (cause) {
    queueMicrotask(() => report(toError(cause)));
  }
};
