import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface SecretsManagerStub {
  /** What a function needs to reach the stub through the real AWS client. */
  readonly environment: Record<string, string>;
  readonly close: () => void;
}

export const startSecretsManager = async (secrets: Record<string, string>): Promise<SecretsManagerStub> => {
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { SecretId } = JSON.parse(body) as { SecretId: string };
    response.setHeader("content-type", "application/x-amz-json-1.1");
    response.end(JSON.stringify({ ARN: SecretId, SecretString: secrets[SecretId] }));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");

  return {
    environment: {
      AWS_REGION: "eu-west-2",
      AWS_ACCESS_KEY_ID: "test",
      AWS_SECRET_ACCESS_KEY: "test",
      AWS_ENDPOINT_URL_SECRETS_MANAGER: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    },
    close: () => server.close(),
  };
};
