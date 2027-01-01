import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { REQUIRE_BANNER, defaultOpenNextOutput } from "./wayfinder-lambda-stack.js";

await build({
  entryPoints: [join(dirname(fileURLToPath(import.meta.url)), "..", "handlers", "web.ts")],
  outfile: join(defaultOpenNextOutput, "server-functions", "default", "wayfinder.mjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  banner: { js: REQUIRE_BANNER },
});
