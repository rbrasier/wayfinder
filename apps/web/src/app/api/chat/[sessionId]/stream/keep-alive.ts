// A proxy or CDN in front of the app (a CDN's origin read timeout is often 60
// seconds) closes a response that sends nothing for a while. A
// turn on a large template step can be silent that long while the model fills
// field values that are never streamed as text, or while the readiness
// cross-check runs, so the user saw the stream break although the turn finished
// on the server. An SSE comment line is ignored by every
// event-stream parser, the AI SDK's included, so it keeps the connection open
// without the client seeing anything. Comments are only written between the
// SDK's chunks, each of which is a whole event, so an event is never split.
const KEEP_ALIVE = new TextEncoder().encode(": keep-alive\n\n");
const DEFAULT_INTERVAL_MS = 15_000;

export const withKeepAlive = (response: Response, intervalMs = DEFAULT_INTERVAL_MS): Response => {
  if (!response.body) return response;

  const reader = response.body.getReader();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = undefined;
  };

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setInterval(() => controller.enqueue(KEEP_ALIVE), intervalMs);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          stop();
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        stop();
        controller.error(error);
      }
    },
    cancel(reason) {
      stop();
      return reader.cancel(reason);
    },
  });

  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
};
