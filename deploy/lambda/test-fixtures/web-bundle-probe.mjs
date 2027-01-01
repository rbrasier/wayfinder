// Runs the UI function the way Lambda does: a fresh process, the handler loaded from
// the deployed directory, and the runtime's streaming global. Prints one JSON line.
import { join } from "node:path";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";

const [directory] = process.argv.slice(2);

let streamed = false;
globalThis.awslambda = {
  streamifyResponse: (handler) => {
    streamed = true;
    return handler;
  },
};

const { handler } = await import(pathToFileURL(join(directory, "wayfinder.mjs")).href);

const call = async (method, path) => {
  const chunks = [];
  const response = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(Buffer.from(chunk));
      done();
    },
  });
  response.setContentType = () => {};
  await handler(
    {
      version: "2.0",
      rawPath: path,
      rawQueryString: "",
      headers: { host: "wayfinder.example.com" },
      requestContext: { http: { method, path, sourceIp: "203.0.113.1" }, domainName: "wayfinder.example.com" },
      isBase64Encoded: false,
    },
    response,
    {},
  );
  // The head is JSON, then eight zero bytes, then the body.
  const answer = Buffer.concat(chunks);
  const headLength = answer.indexOf(Buffer.alloc(8));
  return {
    ...JSON.parse(answer.subarray(0, headLength).toString()),
    body: answer.subarray(headLength + 8).toString(),
  };
};

const login = await call("GET", "/login");
const result = {
  streamed,
  login: login.statusCode,
  loginShowsAProblem: /Backend unavailable|Backend refused|Versions don/.test(login.body),
  branding: (await call("GET", "/api/trpc/settings.getBranding")).body,
  tick: (await call("POST", "/api/internal/scheduler/tick")).statusCode,
};
console.log(`RESULT ${JSON.stringify(result)}`);
process.exit(0);
