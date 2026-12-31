import { App, assertions } from "aws-cdk-lib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WayfinderLambdaStack } from "../infra/wayfinder-lambda-stack.js";

export const openNextFixture = join(dirname(fileURLToPath(import.meta.url)), "open-next");

export const secretArn = (name: string): string =>
  `arn:aws:secretsmanager:eu-west-2:123456789012:secret:${name}-AbCdEf`;

export interface SynthesisedStack {
  readonly template: assertions.Template;
  /** The directory a function is deployed from, found by the start of its logical id. */
  readonly bundleOf: (functionName: string) => string;
}

export const synthStack = (): SynthesisedStack => {
  const app = new App();
  const stack = new WayfinderLambdaStack(app, "TestStack", {
    env: { account: "123456789012", region: "eu-west-2" },
    vpcId: "vpc-12345678",
    databaseSecretArn: secretArn("db"),
    databaseInstanceIdentifier: "wayfinder-db",
    databaseEndpointAddress: "wayfinder-db.abc123.eu-west-2.rds.amazonaws.com",
    databaseListenUrlSecretArn: secretArn("listen"),
    documentsBucketName: "wayfinder-documents",
    applicationSecretArn: secretArn("app"),
    schedulerTickSecretArn: secretArn("tick"),
    publicBaseUrl: "https://wayfinder.example.com",
    openNextOutputDirectory: openNextFixture,
  });
  const { directory } = app.synth();
  const template = assertions.Template.fromStack(stack);

  const bundleOf = (functionName: string): string => {
    const functions = Object.entries(template.findResources("AWS::Lambda::Function"));
    const found = functions.find(([id]) => id.startsWith(functionName));
    if (!found) throw new Error(`The stack has no ${functionName}.`);
    return join(directory, `asset.${found[1].Properties.Code.S3Key.replace(/\.zip$/, "")}`);
  };

  return { template, bundleOf };
};
