import { createForwarder } from "../../../../src/lib/forwarder/forward-to-backend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const forward = createForwarder({
  backendUrl: process.env.BACKEND_URL ?? "http://127.0.0.1:3101",
  idleTimeoutMs: 10 * 60 * 1000,
  signCaller: async () => ({ "x-proof-caller": process.env.PROOF_CALLER_SECRET ?? "" }),
});

export { forward as DELETE, forward as GET, forward as HEAD, forward as PATCH, forward as POST, forward as PUT };
