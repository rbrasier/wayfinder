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
  env: {
    NEXT_PUBLIC_APP_VERSION: readAppVersion(),
  },
  transpilePackages: [
    "@wayfinder/api",
    "@wayfinder/domain",
    "@wayfinder/application",
    "@wayfinder/adapters",
    "@wayfinder/shared",
  ],
  serverExternalPackages: [
    // Local embeddings (ADR-017): native onnxruntime-node binary + dynamic
    // requires that webpack must not bundle.
    "@huggingface/transformers",
    "onnxruntime-node",
    "pino",
    "pino-pretty",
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
  webpack: (config, { isServer }) => {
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

    if (isServer) {
      // pdf-parse depends on pdfjs-dist/legacy/build/pdf.mjs, a pre-bundled webpack
      // artifact containing __webpack_modules__ internals. When Next.js's webpack
      // re-processes it through transpilePackages, Object.defineProperty is called on
      // a non-existent exports object. serverExternalPackages does not cover deps of
      // transpilePackages because it resolves the full pnpm store path first; adding
      // explicit webpack externals here intercepts at the import-request level instead.
      const existingExternals = config.externals;
      const existingList = Array.isArray(existingExternals)
        ? existingExternals
        : existingExternals != null
          ? [existingExternals]
          : [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (config as any).externals = [
        ...existingList,
        "pdf-parse",
        /pdfjs-dist/,
        // @huggingface/transformers and onnxruntime-node contain native Node.js
        // binaries that webpack cannot parse. serverExternalPackages alone does
        // not prevent webpack from following dynamic imports of these packages
        // when the import originates inside a transpilePackages module. Regex
        // externals intercept at the resolver level before any file is read,
        // matching the package root and any sub-path imports (e.g.
        // onnxruntime-node/dist/binding).
        /^@huggingface\/transformers/,
        /^onnxruntime/,
      ];
    }

    return config;
  },
};

export default config;
