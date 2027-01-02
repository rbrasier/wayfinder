import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  CfnOutput,
  Duration,
  Stack,
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
  aws_ec2 as ec2,
  aws_events as events,
  aws_events_targets as targets,
  aws_lambda as lambda,
  aws_lambda_nodejs as nodejs,
  aws_rds as rds,
  aws_s3 as s3,
  aws_s3_deployment as s3deploy,
  aws_secretsmanager as secretsmanager,
  type StackProps,
} from "aws-cdk-lib";
import type { Construct } from "constructs";

const here = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = join(here, "..", "..", "..");
const handlersDirectory = join(here, "..", "handlers");
export const defaultOpenNextOutput = join(repositoryRoot, "apps", "web", ".open-next");

// The framework's own packages are TypeScript source resolved through a
// workspace, so they must be bundled, never marked external. onnxruntime-node is
// the opposite: it is a native binary this target deliberately does not ship
// (ADR-056 §4), so it is excluded and the local embeddings provider is
// unavailable here by construction — which the running app detects and reports.
const EXCLUDED_FROM_BUNDLE = ["@huggingface/transformers", "onnxruntime-node"];

const DATABASE_PORT = 5432;

// Bundled ESM has no `require`, which several inlined CommonJS dependencies call as they
// load. Without it a function fails on its first invocation.
export const REQUIRE_BANNER = [
  "import { createRequire as __createRequire } from 'node:module';",
  "const require = __createRequire(import.meta.url);",
].join(" ");

// pdf.js loads its worker by path at run time, from beside the bundle.
const PDF_WORKER = "packages/adapters/node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs";
// The migrate command applies the generated SQL from a `drizzle` folder where it runs.
const MIGRATIONS = "packages/adapters/drizzle";

// Files the application opens at run time, which the bundler cannot see it needs.
const copyBesideBundle = (path: string): nodejs.ICommandHooks => ({
  beforeBundling: () => [],
  beforeInstall: () => [],
  afterBundling: (repositoryDirectory, outputDirectory) => [
    `cp -R "${join(repositoryDirectory, path)}" "${outputDirectory}"`,
  ],
});

export interface WayfinderLambdaStackProps extends StackProps {
  /** Existing VPC the database lives in. Created outside this stack. */
  readonly vpcId: string;
  /** Secret holding the database `username` and `password`, used by the proxy and the functions. */
  readonly databaseSecretArn: string;
  /** The RDS instance identifier to place behind the proxy. */
  readonly databaseInstanceIdentifier: string;
  /** The RDS instance's endpoint hostname, used to import it as a proxy target. */
  readonly databaseEndpointAddress: string;
  /**
   * Direct (non-proxy) connection string. The session event bus holds a
   * Postgres LISTEN, which needs session mode — RDS Proxy does not provide it
   * (phase §7.6).
   */
  readonly databaseListenUrlSecretArn: string;
  /** Existing bucket for generated documents and uploads. */
  readonly documentsBucketName: string;
  /** Secret holding the application environment as a JSON object: auth keys, provider keys. */
  readonly applicationSecretArn: string;
  /** Shared secret the scheduler tick checks (SCHEDULER_TICK_SECRET). */
  readonly schedulerTickSecretArn: string;
  /** Public origin of the deployment, e.g. https://wayfinder.example.com. */
  readonly publicBaseUrl: string;
  /**
   * Where `npm run build:web` left OpenNext's output. Overridable so a synth
   * test can point at a fixture instead of requiring a full Next.js build.
   */
  readonly openNextOutputDirectory?: string;
}

export class WayfinderLambdaStack extends Stack {
  constructor(scope: Construct, id: string, props: WayfinderLambdaStackProps) {
    super(scope, id, props);

    const openNextOutput = props.openNextOutputDirectory ?? defaultOpenNextOutput;

    const vpc = ec2.Vpc.fromLookup(this, "Vpc", { vpcId: props.vpcId });
    const databaseSecret = secretsmanager.Secret.fromSecretCompleteArn(
      this,
      "DatabaseSecret",
      props.databaseSecretArn,
    );
    const applicationSecret = secretsmanager.Secret.fromSecretCompleteArn(
      this,
      "ApplicationSecret",
      props.applicationSecretArn,
    );
    const databaseListenUrlSecret = secretsmanager.Secret.fromSecretCompleteArn(
      this,
      "DatabaseListenUrlSecret",
      props.databaseListenUrlSecretArn,
    );
    const schedulerTickSecret = secretsmanager.Secret.fromSecretCompleteArn(
      this,
      "SchedulerTickSecret",
      props.schedulerTickSecretArn,
    );
    const documentsBucket = s3.Bucket.fromBucketName(
      this,
      "DocumentsBucket",
      props.documentsBucketName,
    );

    const lambdaSecurityGroup = new ec2.SecurityGroup(this, "LambdaSecurityGroup", {
      vpc,
      description: "Wayfinder Lambda functions",
      allowAllOutbound: true,
    });
    new CfnOutput(this, "FunctionSecurityGroupId", {
      value: lambdaSecurityGroup.securityGroupId,
      description: "The database's own security group must allow this one in on 5432",
    });

    // Lambda concurrency multiplied by pool size exhausts RDS without a proxy
    // (phase §7.6). Every function except migrate goes through it.
    const databaseProxy = new rds.DatabaseProxy(this, "DatabaseProxy", {
      proxyTarget: rds.ProxyTarget.fromInstance(
        rds.DatabaseInstance.fromDatabaseInstanceAttributes(this, "Database", {
          instanceIdentifier: props.databaseInstanceIdentifier,
          instanceEndpointAddress: props.databaseEndpointAddress,
          port: DATABASE_PORT,
          securityGroups: [lambdaSecurityGroup],
          // Required for an imported instance to be usable as a proxy target:
          // without it, synth fails with CouldNotDetermineEngineForProxyTarget.
          engine: rds.DatabaseInstanceEngine.postgres({
            version: rds.PostgresEngineVersion.VER_16,
          }),
        }),
      ),
      secrets: [databaseSecret],
      vpc,
      securityGroups: [lambdaSecurityGroup],
      requireTLS: true,
    });

    const sharedEnvironment: Record<string, string> = {
      NODE_ENV: "production",
      DATABASE_HOST: databaseProxy.endpoint,
      MINIO_BUCKET: props.documentsBucketName,
      MINIO_REGION: this.region,
      // Native S3 signs virtual-hosted style; path style is a MinIO-ism.
      MINIO_PATH_STYLE: "false",
      MINIO_USE_SSL: "true",
      // Hosted embeddings only: onnxruntime-node is not in the artefact.
      EMBEDDINGS_PROVIDER: "openai",
      WEB_BASE_URL: props.publicBaseUrl,
      BETTER_AUTH_URL: props.publicBaseUrl,
    };

    const defaults = {
      runtime: lambda.Runtime.NODEJS_22_X,
      vpc,
      securityGroups: [lambdaSecurityGroup],
      projectRoot: repositoryRoot,
      depsLockFilePath: join(repositoryRoot, "pnpm-lock.yaml"),
      environment: sharedEnvironment,
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: "node22",
        externalModules: EXCLUDED_FROM_BUNDLE,
        banner: REQUIRE_BANNER,
        tsconfig: join(here, "..", "tsconfig.json"),
        commandHooks: copyBesideBundle(PDF_WORKER),
      },
    } satisfies Partial<nodejs.NodejsFunctionProps>;

    // The function reads the secret itself as it starts (handlers/secrets.ts), so it needs
    // both the ARN and the permission. Setting them together keeps one from going missing.
    const provideSecret = (fn: lambda.Function, variable: string, secret: secretsmanager.ISecret): void => {
      fn.addEnvironment(variable, secret.secretArn);
      secret.grantRead(fn);
    };

    const provideApplicationAccess = (fn: lambda.Function): void => {
      provideSecret(fn, "DATABASE_SECRET_ARN", databaseSecret);
      provideSecret(fn, "APPLICATION_SECRET_ARN", applicationSecret);
      documentsBucket.grantReadWrite(fn);
    };

    // There is no hand-written web handler. OpenNext builds the Next.js app from
    // a stock `next build` — which is why it was chosen over the Lambda Web
    // Adapter, whose `output: "standalone"` requirement would change the web
    // build for every provider (ADR-056, Alternatives) — and emits a server
    // bundle this stack consumes. Run `npm run build:web` before `cdk deploy`.
    //
    // A turn runs to roughly 300s, so nothing here may sit on API Gateway's 30s
    // cap; the web function is fronted by a Function URL instead (phase §6).
    //
    // It holds no credential: the UI reaches the backend function below with a signed
    // request and nothing else (ADR-071 §2). The stack makes the signing key, so there is
    // nothing for an operator to create or copy.
    const uiBackendSecret = new secretsmanager.Secret(this, "UiBackendSecret", {
      description: "Signs the UI function's requests to the backend function",
      generateSecretString: { passwordLength: 64, excludePunctuation: true },
    });

    const backendFunction = new nodejs.NodejsFunction(this, "BackendFunction", {
      ...defaults,
      entry: join(handlersDirectory, "backend.ts"),
      memorySize: 2048,
      timeout: Duration.seconds(300),
    });
    provideApplicationAccess(backendFunction);
    provideSecret(backendFunction, "DATABASE_LISTEN_URL_SECRET_ARN", databaseListenUrlSecret);
    provideSecret(backendFunction, "UI_BACKEND_SECRET_ARN", uiBackendSecret);

    // Reachable from outside like any Function URL, and useless there: every address
    // under /api refuses a request the UI did not sign.
    const backendFunctionUrl = backendFunction.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });

    // Outside the VPC: it needs the backend's public address and its signing key, and
    // nothing in here.
    const webFunction = new lambda.Function(this, "WebFunction", {
      runtime: lambda.Runtime.NODEJS_22_X,
      code: lambda.Code.fromAsset(join(openNextOutput, "server-functions", "default")),
      // handlers/web.ts, which reads the signing key and then loads OpenNext's index.mjs.
      handler: "wayfinder.handler",
      memorySize: 1024,
      timeout: Duration.seconds(300),
      environment: { NODE_ENV: "production", BACKEND_URL: backendFunctionUrl.url },
    });
    provideSecret(webFunction, "UI_BACKEND_SECRET_ARN", uiBackendSecret);

    const webFunctionUrl = webFunction.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      // Buffered responses cannot stream a chat turn into the browser.
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });

    const apiFunction = new nodejs.NodejsFunction(this, "ApiFunction", {
      ...defaults,
      entry: join(handlersDirectory, "api.ts"),
      memorySize: 1024,
      timeout: Duration.seconds(60),
    });
    provideApplicationAccess(apiFunction);

    const apiFunctionUrl = apiFunction.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      invokeMode: lambda.InvokeMode.BUFFERED,
    });

    const migrateFunction = new nodejs.NodejsFunction(this, "MigrateFunction", {
      ...defaults,
      entry: join(handlersDirectory, "migrate.ts"),
      bundling: { ...defaults.bundling, commandHooks: copyBesideBundle(MIGRATIONS) },
      memorySize: 1024,
      timeout: Duration.minutes(10),
      environment: {
        ...sharedEnvironment,
        // Migrations run DDL, which a proxy in transaction mode will not carry.
        DATABASE_HOST: props.databaseEndpointAddress,
      },
    });
    provideSecret(migrateFunction, "DATABASE_SECRET_ARN", databaseSecret);

    const extractionTick = new nodejs.NodejsFunction(this, "ExtractionTickFunction", {
      ...defaults,
      entry: join(handlersDirectory, "tick-extraction.ts"),
      memorySize: 1024,
      timeout: Duration.minutes(5),
    });
    provideApplicationAccess(extractionTick);

    // Long enough for the longest MCP call (every page, ADR-062 §3) to finish
    // inside the invocation that started it.
    const mcpCallTick = new nodejs.NodejsFunction(this, "McpCallTickFunction", {
      ...defaults,
      entry: join(handlersDirectory, "tick-mcp-calls.ts"),
      memorySize: 512,
      timeout: Duration.minutes(11),
    });
    provideApplicationAccess(mcpCallTick);

    const retentionTick = new nodejs.NodejsFunction(this, "RetentionTickFunction", {
      ...defaults,
      entry: join(handlersDirectory, "tick-retention.ts"),
      memorySize: 512,
      timeout: Duration.minutes(15),
    });
    provideApplicationAccess(retentionTick);

    // One minute is EventBridge's floor. An operator watching a run is not held
    // to it — the run screen drives the batch engine itself (phase §5.4).
    new events.Rule(this, "ExtractionTickRule", {
      schedule: events.Schedule.rate(Duration.minutes(1)),
      targets: [new targets.LambdaFunction(extractionTick)],
    });

    new events.Rule(this, "McpCallTickRule", {
      schedule: events.Schedule.rate(Duration.minutes(1)),
      targets: [new targets.LambdaFunction(mcpCallTick)],
    });

    new events.Rule(this, "RetentionSweepRule", {
      schedule: events.Schedule.rate(Duration.days(1)),
      targets: [new targets.LambdaFunction(retentionTick)],
    });

    // One tick fires due schedules and then runs queued document generation, so it gets
    // as long as a function can have.
    const schedulerTick = new nodejs.NodejsFunction(this, "SchedulerTickFunction", {
      ...defaults,
      entry: join(handlersDirectory, "tick-scheduler.ts"),
      memorySize: 1024,
      timeout: Duration.minutes(15),
    });
    provideApplicationAccess(schedulerTick);
    provideSecret(schedulerTick, "SCHEDULER_TICK_SECRET_ARN", schedulerTickSecret);

    new events.Rule(this, "SchedulerTickRule", {
      schedule: events.Schedule.rate(Duration.minutes(1)),
      targets: [new targets.LambdaFunction(schedulerTick)],
    });

    const staticAssetsBucket = new s3.Bucket(this, "StaticAssetsBucket", {
      enforceSSL: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    });

    new s3deploy.BucketDeployment(this, "StaticAssetsDeployment", {
      sources: [s3deploy.Source.asset(join(openNextOutput, "assets"))],
      destinationBucket: staticAssetsBucket,
    });

    // CloudFront is the single public origin: it fronts the web Function URL and
    // routes the one long-lived path to the always-on SSE service (phase §7.1).
    new cloudfront.Distribution(this, "Distribution", {
      defaultBehavior: {
        origin: new origins.FunctionUrlOrigin(webFunctionUrl),
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      additionalBehaviors: {
        // Built assets are immutable and content-hashed; serving them from the
        // function would bill compute for a file read.
        "/_next/static/*": {
          origin: origins.S3BucketOrigin.withOriginAccessControl(staticAssetsBucket),
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
        "/v1/webhooks/*": {
          origin: new origins.FunctionUrlOrigin(apiFunctionUrl),
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
      },
    });
  }
}
