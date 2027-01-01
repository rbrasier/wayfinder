import { beforeAll, describe, expect, it } from "vitest";
import { assertions } from "aws-cdk-lib";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { build } from "esbuild";
import { openNextFixture, secretArn, synthStack } from "../test-fixtures/synth-stack";
import { REQUIRE_BANNER } from "./wayfinder-lambda-stack";

const functionNames = [
  "BackendFunction",
  "ApiFunction",
  "MigrateFunction",
  "ExtractionTickFunction",
  "McpCallTickFunction",
  "RetentionTickFunction",
  "SchedulerTickFunction",
];

// The runtime provides this global before it loads a handler.
const RUNTIME_STUB = "globalThis.awslambda = { streamifyResponse: (handler) => handler };";

const secretNames = ["db", "app", "listen", "tick"];

// Synthesised once and shared. Every synth bundles every handler with esbuild,
// which is seconds of work — and worth paying once, because it proves the
// handlers actually bundle (the failure mode a deploy would otherwise find
// first). Asserting against the finished template is free.
let template: assertions.Template;
let bundleOf: (functionName: string) => string;

beforeAll(() => {
  ({ template, bundleOf } = synthStack());
}, 120_000);

// A new process each time: the bundles sit in a temporary directory, so nothing
// they left out can be found in this repository's node_modules.
const runModule = (script: string): string =>
  execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: tmpdir(),
    encoding: "utf8",
  }).trim();

describe("WayfinderLambdaStack", () => {
  it("bundles handlers that load, which bundling without an error does not prove", () => {
    for (const functionName of functionNames) {
      const url = JSON.stringify(pathToFileURL(join(bundleOf(functionName), "index.mjs")).href);
      const loaded = runModule(
        `${RUNTIME_STUB} const { handler } = await import(${url}); console.log(typeof handler); process.exit(0);`,
      );
      expect(loaded, functionName).toBe("function");
    }
  }, 60_000);

  it("ships what a function needs to read a PDF, without the native library", async () => {
    const probe = join(bundleOf("ExtractionTickFunction"), "pdf-probe.mjs");
    await build({
      entryPoints: [join(openNextFixture, "..", "pdf-probe.ts")],
      outfile: probe,
      bundle: true,
      platform: "node",
      format: "esm",
      external: ["@huggingface/transformers", "onnxruntime-node"],
      banner: { js: REQUIRE_BANNER },
    });

    const output = runModule(`await import(${JSON.stringify(pathToFileURL(probe).href)});`);

    expect(output).toContain("text: Quarterly supplier review");
    expect(output).toContain("anchor: 1");
  }, 60_000);

  const resourceNamed = (type: string, prefix: string) => {
    const found = Object.entries(template.findResources(type)).filter(([id]) => id.startsWith(prefix));
    expect(found, `${type} ${prefix}`).toHaveLength(1);
    return found[0]?.[1].Properties;
  };

  const secretsReadableBy = (functionName: string): string[] => {
    const policy = JSON.stringify(resourceNamed("AWS::IAM::Policy", `${functionName}ServiceRole`).PolicyDocument);
    return secretNames.filter((name) => policy.includes(secretArn(name)));
  };

  const environmentOf = (functionName: string) =>
    resourceNamed("AWS::Lambda::Function", functionName).Environment.Variables;

  const arnsGivenTo = (functionName: string): string[] => {
    const values = Object.values(environmentOf(functionName));
    return secretNames.filter((name) => values.includes(secretArn(name)));
  };

  it.each([
    ["BackendFunction", ["db", "app", "listen"]],
    ["SchedulerTickFunction", ["db", "app", "tick"]],
    ["WebFunction", []],
    ["ApiFunction", ["db", "app"]],
    ["ExtractionTickFunction", ["db", "app"]],
    ["McpCallTickFunction", ["db", "app"]],
    ["RetentionTickFunction", ["db", "app"]],
    ["MigrateFunction", ["db"]],
  ])("tells %s which secrets to read, and lets it read exactly those", (functionName, expected) => {
    expect(arnsGivenTo(functionName)).toEqual(expected);
    expect(secretsReadableBy(functionName)).toEqual(expected);
  });

  it("puts no secret's value in a function's configuration, where anyone who can view it could read it", () => {
    const functions = JSON.stringify(template.findResources("AWS::Lambda::Function"));

    expect(functions).not.toContain("{{resolve:secretsmanager");
  });

  it("sends every function to the proxy except migrate, whose DDL needs a direct connection", () => {
    const direct = "wayfinder-db.abc123.eu-west-2.rds.amazonaws.com";
    const proxied = functionNames.filter((name) => name !== "MigrateFunction");

    for (const name of proxied) {
      expect(JSON.stringify(environmentOf(name).DATABASE_HOST), name).toContain("DatabaseProxy");
    }
    expect(environmentOf("MigrateFunction").DATABASE_HOST).toBe(direct);
  });

  it("starts the UI function through the entry that reads its signing key first", () => {
    expect(resourceNamed("AWS::Lambda::Function", "WebFunction").Handler).toBe("wayfinder.handler");
  });

  it("names the security group the database has to let in", () => {
    template.hasOutput("FunctionSecurityGroupId", {});
  });

  it("streams the UI's and the backend's responses, because a turn runs to ~300s", () => {
    const urls = Object.values(template.findResources("AWS::Lambda::Url"));

    expect(urls.filter((url) => url.Properties.InvokeMode === "RESPONSE_STREAM")).toHaveLength(2);
    for (const name of ["WebFunction", "BackendFunction"]) {
      expect(resourceNamed("AWS::Lambda::Function", name).Timeout, name).toBe(300);
    }
  });

  it("gives the UI function the link to the backend, and nothing else to use or read", () => {
    const keyOf = (name: string) => JSON.stringify(environmentOf(name).UI_BACKEND_SECRET_ARN);
    const policy = resourceNamed("AWS::IAM::Policy", "WebFunctionServiceRole").PolicyDocument;

    expect(Object.keys(environmentOf("WebFunction")).sort()).toEqual([
      "BACKEND_URL",
      "NODE_ENV",
      "UI_BACKEND_SECRET_ARN",
    ]);
    expect(policy.Statement).toHaveLength(1);
    expect(JSON.stringify(policy.Statement[0].Resource)).toBe(keyOf("WebFunction"));
    expect(keyOf("BackendFunction")).toBe(keyOf("WebFunction"));
    expect(resourceNamed("AWS::Lambda::Function", "WebFunction").VpcConfig).toBeUndefined();
  });

  it("configures every function for real S3 rather than MinIO's path style", () => {
    const functions = template.findResources("AWS::Lambda::Function");

    for (const fn of Object.values(functions)) {
      const variables = fn.Properties?.Environment?.Variables;
      if (!variables?.MINIO_BUCKET) continue;
      expect(variables.MINIO_PATH_STYLE).toBe("false");
      expect(variables.MINIO_REGION).toBeDefined();
    }
  });

  it("pins every function to a hosted embeddings provider", () => {
    const functions = template.findResources("AWS::Lambda::Function");
    const appFunctions = Object.values(functions).filter(
      (fn) => fn.Properties?.Environment?.Variables?.MINIO_BUCKET,
    );

    expect(appFunctions.length).toBeGreaterThan(0);
    for (const fn of appFunctions) {
      expect(fn.Properties.Environment.Variables.EMBEDDINGS_PROVIDER).toBe("openai");
    }
  });

  it("puts the database behind a proxy, since concurrency times pool size exhausts RDS", () => {
    template.resourceCountIs("AWS::RDS::DBProxy", 1);
  });

  it("ticks extraction every minute — EventBridge's floor", () => {
    template.hasResourceProperties("AWS::Events::Rule", {
      ScheduleExpression: "rate(1 minute)",
    });
  });

  it("drains queued MCP calls every minute, with time for the longest call to finish", () => {
    const [mcpFunctionId] = Object.keys(
      template.findResources("AWS::Lambda::Function", { Properties: { Timeout: 660 } }),
    );
    expect(mcpFunctionId).toBeDefined();
    const rules = Object.values(template.findResources("AWS::Events::Rule"));
    const mcpRule = rules.find((rule) =>
      JSON.stringify(rule.Properties?.Targets ?? []).includes(`"${mcpFunctionId}"`),
    );
    expect(mcpRule?.Properties?.ScheduleExpression).toBe("rate(1 minute)");
  });

  it("sweeps retention daily", () => {
    template.hasResourceProperties("AWS::Events::Rule", {
      ScheduleExpression: "rate(1 day)",
    });
  });

  it("ticks the scheduler every minute, inside AWS rather than through the public address", () => {
    const rule = resourceNamed("AWS::Events::Rule", "SchedulerTickRule");

    expect(rule.ScheduleExpression).toBe("rate(1 minute)");
    expect(JSON.stringify(rule.Targets)).toContain("SchedulerTickFunction");
    template.resourceCountIs("AWS::Events::ApiDestination", 0);
  });

  it("serves built assets from S3, not from the function", () => {
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CacheBehaviors: assertions.Match.arrayWith([
          assertions.Match.objectLike({ PathPattern: "/_next/static/*" }),
        ]),
      },
    });
  });

  it("routes the n8n webhook to the api function, the one path with outside ingress", () => {
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CacheBehaviors: assertions.Match.arrayWith([
          assertions.Match.objectLike({ PathPattern: "/v1/webhooks/*" }),
        ]),
      },
    });
  });
});
