// Runs the web function the way Lambda does: a fresh process, the handler loaded from
// the deployed directory, and the runtime's streaming global. Prints one JSON line.
import { createRequire } from "node:module";
import { join } from "node:path";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";

const [directory, pdfBase64] = process.argv.slice(2);

let streamed = false;
globalThis.awslambda = {
  streamifyResponse: (handler) => {
    streamed = true;
    return handler;
  },
};

const { handler } = await import(pathToFileURL(join(directory, "wayfinder.mjs")).href);

const call = async (method, path, headers = {}) => {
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
      headers: { host: "wayfinder.example.com", ...headers },
      requestContext: { http: { method, path, sourceIp: "203.0.113.1" }, domainName: "wayfinder.example.com" },
      isBase64Encoded: false,
    },
    response,
    {},
  );
  // The head is JSON, then eight zero bytes, then the body.
  const answer = Buffer.concat(chunks);
  return JSON.parse(answer.subarray(0, answer.indexOf(Buffer.alloc(8))).toString()).statusCode;
};

const requireFromServer = createRequire(join(directory, "apps/web/.next/server/index.js"));
const { PDFParse } = requireFromServer("pdf-parse");
const pdf = await new PDFParse({ data: Buffer.from(pdfBase64, "base64") }).getText();

const tick = "/api/internal/scheduler/tick";
const result = {
  streamed,
  login: await call("GET", "/login"),
  tickWithoutSecret: await call("POST", tick),
  tickWithSecret: await call("POST", tick, { "x-scheduler-secret": "tick-from-secrets-manager" }),
  pdf: pdf.text,
};
console.log(`RESULT ${JSON.stringify(result)}`);
process.exit(0);
