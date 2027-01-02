import { describe, expect, it, vi } from "vitest";
import { runInBackground } from "./run-in-background";

describe("runInBackground", () => {
  it("returns before the work finishes", async () => {
    let finished = false;
    const work = () => new Promise<void>((resolve) => setTimeout(() => { finished = true; resolve(); }, 30));

    runInBackground(work, vi.fn());

    expect(finished).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(finished).toBe(true);
  });

  it("reports a failure instead of leaving an unhandled rejection", async () => {
    const report = vi.fn();
    runInBackground(() => Promise.reject(new Error("generation failed")), report);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: "generation failed" }));
  });

  it("reports a synchronous throw the same way", async () => {
    const report = vi.fn();
    runInBackground(() => { throw new Error("boom"); }, report);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: "boom" }));
  });
});
