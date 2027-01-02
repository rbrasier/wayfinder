import type { Server } from "node:http";

/**
 * Stops accepting requests, waits for those in progress, and cuts off any still open
 * after `deadlineMs`: one stuck connection must not hold up a deployment.
 */
export const closeWithin = (server: Server, deadlineMs: number): Promise<void> =>
  new Promise((resolve) => {
    const deadline = setTimeout(() => server.closeAllConnections(), deadlineMs);
    server.close(() => {
      clearTimeout(deadline);
      resolve();
    });
    // A kept-alive connection with nothing on it would otherwise count as open.
    server.closeIdleConnections();
  });
