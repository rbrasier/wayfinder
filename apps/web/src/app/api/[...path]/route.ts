import { backendConnection } from "@/lib/backend-connection";
import { createForwarder, type Forward } from "@/lib/forwarder/forward-to-backend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Far above any silence in normal use: event streams send a heartbeat, and a turn
// that thinks for minutes before its first word is still working.
const IDLE_TIMEOUT_MS = 10 * 60 * 1000;

let forward: Forward | null = null;

const forwardToBackend: Forward = (request) => {
  forward ??= createForwarder({ ...backendConnection(), idleTimeoutMs: IDLE_TIMEOUT_MS });
  return forward(request);
};

export {
  forwardToBackend as DELETE,
  forwardToBackend as GET,
  forwardToBackend as HEAD,
  forwardToBackend as OPTIONS,
  forwardToBackend as PATCH,
  forwardToBackend as POST,
  forwardToBackend as PUT,
};
