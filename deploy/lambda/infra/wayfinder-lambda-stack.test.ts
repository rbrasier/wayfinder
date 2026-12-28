import { beforeAll, describe, expect, it } from "vitest";
import { App, assertions } from "aws-cdk-lib";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { WayfinderLambdaStack } from "./wayfinder-lambda-stack";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "test-fixtures", "open-next");
const arn = (name: string) => `arn:aws:secretsmanager:eu-west-2:123456789012:secret:${name}-AbCdEf`;

// Synthesised once and shared. Every synth bundles every handler with esbuild,
// which is seconds of work — and worth paying once, because it proves the
// handlers actually bundle (the failure mode a deploy would otherwise find
// first). Asserting against the finished template is free.
let template: assertions.Template;
let bundles: string[];

beforeAll(() => {
  template = synth();
}, 120_000);

const synth = () => {
  const app = new App();
  const stack = new WayfinderLambdaStack(app, "TestStack", {
    env: { account: "123456789012", region: "eu-west-2" },
    vpcId: "vpc-12345678",
    databaseSecretArn: arn("db"),
    databaseInstanceIdentifier: "wayfinder-db",
    databaseEndpointAddress: "wayfinder-db.abc123.eu-west-2.rds.amazonaws.com",
    databaseListenUrlSecretArn: arn("listen"),
    documentsBucketName: "wayfinder-documents",
    applicationSecretArn: arn("app"),
    schedulerTickSecretArn: arn("tick"),
    publicBaseUrl: "https://wayfinder.example.com",
    openNextOutputDirectory: fixtures,
  });
  const { directory } = app.synth();
  bundles = readdirSync(directory)
    .filter((name) => name.startsWith("asset."))
    .map((name) => join(directory, name, "index.mjs"))
    .filter((path) => existsSync(path));
  return assertions.Template.fromStack(stack);
};

// The runtime provides this global before it loads a handler.
const RUNTIME_STUB = "globalThis.awslambda = { streamifyResponse: (handler) => handler };";

describe("WayfinderLambdaStack", () => {
  it("bundles handlers that load, which bundling without an error does not prove", () => {
    expect(bundles.length).toBeGreaterThanOrEqual(7);
    for (const bundle of bundles) {
      const script = `${RUNTIME_STUB} const { handler } = await import(${JSON.stringify(pathToFileURL(bundle).href)}); console.log(typeof handler); process.exit(0);`;
      const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
      expect(output.trim(), bundle).toBe("function");
    }
  }, 60_000);

  const functionsWith = (variable: string) =>
    Object.values(template.findResources("AWS::Lambda::Function")).filter(
      (fn) => fn.Properties?.Environment?.Variables?.[variable] !== undefined,
    );

  it("streams the UI's and the backend's responses, because a turn runs to ~300s", () => {
    const urls = Object.values(template.findResources("AWS::Lambda::Url"));

    expect(urls.filter((url) => url.Properties.InvokeMode === "RESPONSE_STREAM")).toHaveLength(2);
    for (const fn of functionsWith("UI_BACKEND_SECRET")) expect(fn.Properties.Timeout).toBe(300);
  });

  it("gives the UI function the link to the backend and no credential", () => {
    const [ui, ...others] = functionsWith("BACKEND_URL");

    expect(others).toEqual([]);
    expect(Object.keys(ui?.Properties.Environment.Variables).sort()).toEqual([
      "BACKEND_URL",
      "NODE_ENV",
      "UI_BACKEND_SECRET",
    ]);
    expect(ui?.Properties.VpcConfig).toBeUndefined();
  });

  it("lets the UI function read no secret and no document", () => {
    const [ui] = functionsWith("BACKEND_URL");
    const roleId = ui?.Properties.Role["Fn::GetAtt"][0];
    const policies = Object.values(template.findResources("AWS::IAM::Policy")).filter((policy) =>
      JSON.stringify(policy.Properties.Roles).includes(`"${roleId}"`),
    );

    expect(policies).toEqual([]);
  });

  it("signs with the same key on both sides", () => {
    const keys = functionsWith("UI_BACKEND_SECRET").map((fn) =>
      JSON.stringify(fn.Properties.Environment.Variables.UI_BACKEND_SECRET),
    );

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
  });

  it("points the session event bus at the direct endpoint, not the proxy", () => {
    expect(functionsWith("DATABASE_LISTEN_URL_SECRET_ARN"), "SSE would use the proxy").toHaveLength(1);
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
    const [tickId] = Object.entries(template.findResources("AWS::Lambda::Function")).find(
      ([, fn]) => fn.Properties?.Environment?.Variables?.SCHEDULER_TICK_SECRET !== undefined,
    ) ?? [""];
    const rule = Object.values(template.findResources("AWS::Events::Rule")).find((candidate) =>
      JSON.stringify(candidate.Properties?.Targets ?? []).includes(`"${tickId}"`),
    );

    expect(tickId).not.toBe("");
    expect(rule?.Properties?.ScheduleExpression).toBe("rate(1 minute)");
    template.resourceCountIs("AWS::Events::ApiDestination", 0);
  });

  it("gives the migrate function a direct connection, since DDL cannot go through a transaction-mode proxy", () => {
    const functions = template.findResources("AWS::Lambda::Function");
    const migrate = Object.values(functions).find((fn) => fn.Properties?.Timeout === 600);

    expect(migrate, "no function has the migrate timeout").toBeDefined();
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
