import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describeTypes } from "./describe-types.js";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "contract-"));
});

afterEach(() => rmSync(directory, { recursive: true, force: true }));

const describeWith = (flowSource: string): Record<string, string> => {
  writeFileSync(join(directory, "flow.ts"), flowSource);
  return describeTypes({
    probePath: join(directory, "probe.ts"),
    probeSource: `import type { Flow } from "./flow"; export type Result = { flows: Flow[] };`,
    // The smallest library: loading the DOM for each case makes this slow enough to time out.
    compilerOptions: { strict: true, lib: ["lib.es5.d.ts"], types: [] },
  });
};

const FLOW = "export interface Flow { id: string; parent?: Flow; state: 'draft' | 'live' }";

describe("describeTypes", () => {
  it("spells out referenced types, stopping where one refers to itself", () => {
    const { Result } = describeWith(FLOW);

    expect(Result).toContain("id: string");
    expect(Result).toContain('"draft" | "live"');
    expect(Result).toContain("recursive");
  });

  it("changes when a nested type gains a field or an optional marker", () => {
    const before = describeWith(FLOW);

    expect(describeWith(FLOW.replace("id: string", "id: string; name: string"))).not.toEqual(before);
    expect(describeWith(FLOW.replace("id:", "id?:"))).not.toEqual(before);
  });

  it("ignores comments, renames of a type and the order things are written in", () => {
    const before = describeWith(FLOW);

    const rewritten = `// a comment
      interface Renamed { state: 'live' | 'draft'; parent?: Renamed; id: string }
      export type Flow = Renamed;`;
    expect(describeWith(rewritten)).toEqual(before);
  });

  it("records what a stream yields, and nothing that depends on the compiler's own numbering", () => {
    const { Result } = describeWith(`
      declare const tag: unique symbol;
      interface AsyncGenerator<T> { next(): T }
      export interface Flow { stream: AsyncGenerator<{ token: string }>; [tag]: string }`);

    expect(Result).toContain("AsyncGenerator<{ token: string }>");
    expect(Result).toContain("__@tag: string");
  });

  it("refuses a type it cannot see into, rather than recording nothing", () => {
    expect(() => describeWith("export interface Flow { id: any }")).toThrow(/any/);
    expect(() => describeWith("export type Other = string")).toThrow(/Flow/);
  });
});
