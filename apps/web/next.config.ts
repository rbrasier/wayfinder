import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

// The product version lives in the repo-root VERSION file, not in this package's
// package.json (which carries its own). The About modal shows it, so it is
// inlined at build time rather than fetched.
const readAppVersion = (): string => {
  try {
    return readFileSync(join(process.cwd(), "..", "..", "VERSION"), "utf8").trim();
  } catch {
    return "unknown";
  }
};

const config: NextConfig = {
  reactStrictMode: true,
  typedRoutes: true,
  // For the UI-only image: a build that carries just the files the UI loads. Every
  // other target runs `next start` or packages the ordinary build.
  output: process.env.WAYFINDER_UI_IMAGE === "true" ? "standalone" : undefined,
  experimental: {
    // `next dev` keeps server-side responses across edits, even uncached ones, so a
    // page would go on showing the backend's old answer after a change to it.
    serverComponentsHmrCache: false,
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: readAppVersion(),
  },
  transpilePackages: [
    "@wayfinder/domain",
    "@wayfinder/application",
    "@wayfinder/adapters",
    "@wayfinder/shared",
  ],
  serverExternalPackages: [
    // Tracing (instrumentation.ts): required from apps/web at runtime, so each
    // is a declared dependency of apps/web. The SDK patches `http` through
    // require-in-the-middle, which must see the real module loader.
    "@opentelemetry/sdk-node",
    "@opentelemetry/sdk-trace-node",
    "@opentelemetry/exporter-trace-otlp-http",
    "@opentelemetry/instrumentation",
    "@opentelemetry/instrumentation-http",
    "@opentelemetry/instrumentation-express",
    "@opentelemetry/instrumentation-undici",
    "require-in-the-middle",
  ],
  webpack: (config) => {
    // require-in-the-middle uses dynamic require() calls that webpack cannot
    // statically analyse, producing "Critical dependency" build warnings.
    // The package is already excluded from bundling via serverExternalPackages;
    // noParse tells webpack to skip parsing it so the warning is not emitted.
    const existing = config.module?.noParse;
    const existing_rules: (RegExp | string)[] = Array.isArray(existing)
      ? existing
      : existing != null
        ? [existing as RegExp | string]
        : [];
    config.module.noParse = [...existing_rules, /node_modules[\\/]require-in-the-middle[\\/]/];

    return config;
  },
};

export default config;
