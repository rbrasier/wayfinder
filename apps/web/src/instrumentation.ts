export async function register() {
  // Next.js compiles this file for the edge runtime as well as node. An early
  // `return` does not stop webpack from following the dynamic imports below, but
  // an `if` block does: NEXT_RUNTIME is inlined at build time, so in the edge
  // compilation this folds to `if (false)` and the imports — which reach node-only
  // modules such as @grpc/grpc-js — are eliminated instead of failing to resolve.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // The launcher has checked this already. A host that starts Next.js itself, such
    // as Lambda, has not.
    const { findSplitProblem } = await import("./launcher/launch-plan.mjs");
    const problem = process.env.WAYFINDER_COMBINED === "true" ? null : findSplitProblem(process.env);
    if (problem) {
      console.error(`[ui] ${problem}`);
      process.exit(1);
    }

    // First, so every span after it is recorded. Nothing starts unless an
    // OTLP endpoint (or OTEL_TRACES_EXPORTER=console) is set.
    const { flushTelemetryOnSignals, startTelemetry } = await import("@wayfinder/adapters/telemetry");
    const telemetry = startTelemetry({
      serviceName: "wayfinder-web",
      instrumentExpress: false,
      traceIncomingHttp: false,
    });
    // Next.js owns shutdown and exits once requests drain, so this flush is best effort.
    if (telemetry) flushTelemetryOnSignals(telemetry);
  }
}
