import { describe, expect, it } from "vitest";
import { withKeepAlive } from "./keep-alive";

const encoder = new TextEncoder();

const slowStream = (parts: Array<{ text: string; delayMs: number }>): ReadableStream<Uint8Array> =>
  new ReadableStream({
    async start(controller) {
      for (const part of parts) {
        await new Promise((resolve) => setTimeout(resolve, part.delayMs));
        controller.enqueue(encoder.encode(part.text));
      }
      controller.close();
    },
  });

describe("withKeepAlive", () => {
  it("sends SSE comments while the stream is quiet and passes every event through in order", async () => {
    const original = new Response(
      slowStream([
        { text: "data: one\n\n", delayMs: 0 },
        { text: "data: two\n\n", delayMs: 60 },
      ]),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );

    const text = await withKeepAlive(original, 10).text();

    expect(text).toContain(": keep-alive\n\n");
    expect(text.indexOf("data: one")).toBeLessThan(text.indexOf("data: two"));
    expect(text.replace(/: keep-alive\n\n/g, "")).toBe("data: one\n\ndata: two\n\n");
  });

  it("keeps the status and headers", () => {
    const original = new Response(slowStream([]), { status: 200, headers: { "x-test": "1" } });
    const wrapped = withKeepAlive(original, 10);
    expect(wrapped.status).toBe(200);
    expect(wrapped.headers.get("x-test")).toBe("1");
  });

  it("returns a bodiless response unchanged", () => {
    const original = new Response(null, { status: 204 });
    expect(withKeepAlive(original, 10)).toBe(original);
  });
});
