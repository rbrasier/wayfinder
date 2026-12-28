const controller = new AbortController();

// Aborted when the process is asked to stop. An event stream ends on this, because it
// would otherwise stay open for as long as its tab does; the browser reconnects.
export const shutdownSignal = controller.signal;

export const announceShutdown = (): void => controller.abort();
