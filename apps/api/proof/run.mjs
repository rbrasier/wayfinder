import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "../../web");
const UI = "http://localhost:3100";
const BACKEND = "http://127.0.0.1:3101";
const secret = randomBytes(16).toString("hex");
const env = {
  ...process.env,
  NODE_ENV: "production",
  BETTER_AUTH_URL: UI,
  BACKEND_URL: BACKEND,
  PROOF_BACKEND_PORT: "3101",
  PROOF_CALLER_SECRET: secret,
};
const nextBin = join(dirname(createRequire(join(web, "package.json")).resolve("next/package.json")), "dist/bin/next");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const measurements = {};

const check = async (name, run) => {
  try {
    const detail = await run();
    results.push({ name, ok: true, detail });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
};
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};
const until = async (probe, what, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe().catch(() => undefined);
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
};
const state = () => fetch(`${BACKEND}/api/proof/state`).then((response) => response.json());
const json = (method, body, headers = {}) => ({
  method,
  headers: { "content-type": "application/json", origin: UI, ...headers },
  body: JSON.stringify(body),
});
const rawRequest = (port, lines) =>
  new Promise((resolve) => {
    let answer = "";
    const socket = connect(port, "127.0.0.1", () => socket.write(`${lines.join("\r\n")}\r\n\r\n`));
    socket.setTimeout(3_000, () => socket.destroy());
    socket.on("data", (chunk) => (answer += chunk));
    socket.on("error", () => {});
    socket.on("close", () => resolve(answer));
  });
const rssMb = (pid) => Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))[1]) / 1024);
const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const timeCalls = async (url, init, times = 300) => {
  const taken = [];
  for (let index = 0; index < times; index += 1) {
    const started = performance.now();
    await (await fetch(url, init)).arrayBuffer();
    taken.push(performance.now() - started);
  }
  return Number(median(taken).toFixed(2));
};

await build({
  entryPoints: [join(here, "backend.ts")],
  outfile: join(here, "dist/backend.mjs"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  logLevel: "error",
  alias: { next: join(nextBin, "../../..") },
  external: ["onnxruntime-node", "@huggingface/transformers", "pdf-parse"],
  banner: {
    js: "import{createRequire as __cr}from'node:module';import{fileURLToPath as __f}from'node:url';import{dirname as __d}from'node:path';const require=__cr(import.meta.url),__filename=__f(import.meta.url),__dirname=__d(__filename);",
  },
});
execFileSync(process.execPath, [nextBin, "build", "proof"], { cwd: web, env, stdio: "pipe" });

const backend = spawn(process.execPath, [join(here, "dist/backend.mjs")], { env, stdio: ["ignore", "pipe", "inherit"] });
const ui = spawn(process.execPath, [nextBin, "start", "proof", "-p", "3100"], { cwd: web, env, stdio: ["ignore", "ignore", "inherit"] });
let backendExit = null;
backend.on("exit", (code) => (backendExit = code ?? "signal"));
backend.stdout.resume();

try {
  await until(() => fetch(`${UI}/api/proof/state`).then((response) => response.ok), "both processes");
  const seed = await (await fetch(`${UI}/api/test/seed`, { method: "POST" })).json();
  const { token } = await (await fetch(`${UI}/api/auth/test-session`, json("POST", { email: "admin@example.com" }))).json();
  const cookie = `better-auth.session_token=${token}`;
  const meUrl = (origin) => `${origin}/api/trpc/user.me?batch=1&input=${encodeURIComponent('{"0":{"json":null}}')}`;

  // Started first and awaited last: they spend a minute doing nothing.
  const silences = Promise.all([
    check("a stream survives 65 silent seconds", async () => {
      const body = await (await fetch(`${UI}/api/proof/stream?chunks=2&everyMs=65000`)).text();
      expect(body.trim().split("\n").length === 2, `got ${body.length} bytes`);
    }),
    check("an answer that takes 65 seconds to start arrives", async () => {
      const response = await fetch(`${UI}/api/proof/slow-answer?ms=65000`);
      expect(response.status === 200, `status ${response.status}`);
    }),
    process.argv.includes("--long") &&
      check("a stream runs past 5 minutes", async () => {
        const body = await (await fetch(`${UI}/api/proof/stream?chunks=34&everyMs=10000`)).text();
        expect(body.trim().split("\n").length === 34, `${body.trim().split("\n").length} of 34 chunks`);
      }),
  ]);

  await check("tRPC answers as the signed-in user", async () => {
    const [answer] = await (await fetch(meUrl(UI), { headers: { cookie } })).json();
    expect(JSON.stringify(answer).includes("admin@example.com"), JSON.stringify(answer).slice(0, 200));
  });

  await check("chunks arrive as they are produced", async () => {
    const lags = [];
    const response = await fetch(`${UI}/api/proof/stream?chunks=20&everyMs=50`);
    for await (const chunk of response.body) {
      for (const sentAt of Buffer.from(chunk).toString().trim().split("\n")) lags.push(Date.now() - Number(sentAt));
    }
    expect(Math.max(...lags) < 40, `slowest chunk took ${Math.max(...lags)} ms`);
    return `slowest of 20 took ${Math.max(...lags)} ms`;
  });

  await check("a real chat turn streams, and an open event stream hears about it", async () => {
    const reply = "This scripted answer is long enough to arrive in a good number of separate pieces. ".repeat(4);
    await fetch(`${UI}/api/test/ai-script`, json("POST", { sessionId: seed.sessionId, responses: [{ object: { response: reply, stepCompleteConfidence: 20 } }] }));
    const tab = new AbortController();
    const events = await fetch(`${UI}/api/sessions/${seed.sessionId}/events`, { headers: { cookie }, signal: tab.signal });
    let heard = "";
    const listening = (async () => {
      for await (const chunk of events.body) heard += Buffer.from(chunk).toString();
    })().catch(() => {});

    const startedAt = performance.now();
    const response = await fetch(`${UI}/api/chat/${seed.sessionId}/stream`, json("POST", { messages: [{ role: "user", content: "Hello" }] }, { cookie }));
    expect(response.status === 200, `status ${response.status}`);
    let firstTextAt = 0;
    let text = "";
    for await (const chunk of response.body) {
      const piece = Buffer.from(chunk).toString();
      if (!firstTextAt && piece.includes("text-delta")) firstTextAt = performance.now();
      text += piece;
    }
    const endedAt = performance.now();
    await sleep(300);
    tab.abort();
    await listening;
    expect(firstTextAt && endedAt - firstTextAt > 500, "the reply arrived in one block");
    expect(heard.includes("message.created"), `event stream heard: ${heard.slice(0, 200)}`);
    return `first text after ${Math.round(firstTextAt - startedAt)} ms, finished after ${Math.round(endedAt - startedAt)} ms`;
  });

  await check("closing a tab ends its event subscription", async () => {
    await until(async () => (await state()).eventSubscriptions === 0, "earlier subscriptions to end");
    const tabs = Array.from({ length: 10 }, () => new AbortController());
    await Promise.all(tabs.map((tab) => fetch(`${UI}/api/sessions/${seed.sessionId}/events`, { headers: { cookie }, signal: tab.signal })));
    await until(async () => (await state()).eventSubscriptions === 10, "10 subscriptions");
    for (const tab of tabs) tab.abort();
    await until(async () => (await state()).eventSubscriptions === 0, "subscriptions to end", 5_000);
  });

  await check("a turn whose tab closes still finishes and is saved", async () => {
    const marker = `saved-${randomUUID()}`;
    const reply = `${"Words before the end of this answer. ".repeat(8)}${marker}`;
    await fetch(`${UI}/api/test/ai-script`, json("POST", { sessionId: seed.sessionId, responses: [{ object: { response: reply, stepCompleteConfidence: 20 } }] }));
    const tab = new AbortController();
    const response = await fetch(`${UI}/api/chat/${seed.sessionId}/stream`, { ...json("POST", { messages: [{ role: "user", content: "Again" }] }, { cookie }), signal: tab.signal });
    const reader = response.body.getReader();
    let seen = "";
    while (!seen.includes("text-delta")) seen += Buffer.from((await reader.read()).value).toString();
    expect(!seen.includes(marker), "the turn ended before the tab closed");
    tab.abort();
    const query = `select count(*) from app_session_messages where content like '%${marker}%'`;
    await until(async () => execFileSync("psql", [process.env.DATABASE_URL, "-tAc", query]).toString().trim() !== "0", "the saved reply");
  });

  await check("a 25 MB upload arrives byte-identical", async () => {
    const file = randomBytes(25 * 1024 * 1024);
    const startedAt = performance.now();
    const answer = await (await fetch(`${UI}/api/proof/hash`, { method: "POST", body: file })).json();
    measurements.upload25MbViaUiMs = Math.round(performance.now() - startedAt);
    const directAt = performance.now();
    await (await fetch(`${BACKEND}/api/proof/hash`, { method: "POST", body: file })).json();
    measurements.upload25MbDirectMs = Math.round(performance.now() - directAt);
    expect(answer.sha256 === createHash("sha256").update(file).digest("hex"), `${answer.bytes} bytes arrived`);
  });

  await check("a real document upload is stored", async () => {
    const form = new FormData();
    form.set("file", new File([`Notes. ${"Plain words. ".repeat(200)}`], "notes.txt", { type: "text/plain" }));
    const response = await fetch(`${UI}/api/chat/${seed.sessionId}/uploads`, { method: "POST", body: form, headers: { cookie } });
    const body = await response.text();
    expect(response.status === 201, `status ${response.status}: ${body.slice(0, 200)}`);
    return `${JSON.parse(body).sizeBytes} bytes stored`;
  });

  await check("password sign-up and sign-in set a session cookie", async () => {
    const account = { email: `proof-${randomUUID()}@example.com`, password: "correct-horse-battery-1", name: "Proof" };
    const signUp = await fetch(`${UI}/api/auth/sign-up/email`, json("POST", account));
    expect(signUp.ok, `sign-up ${signUp.status}: ${(await signUp.text()).slice(0, 200)}`);
    const signIn = await fetch(`${UI}/api/auth/sign-in/email`, json("POST", account));
    expect(signIn.ok, `sign-in ${signIn.status}`);
    const session = signIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    const [me] = await (await fetch(meUrl(UI), { headers: { cookie: session } })).json();
    expect(JSON.stringify(me).includes(account.email), "the cookie did not sign the user in");
  });

  const certificate = {
    "x-forwarded-for": "203.0.113.9",
    "x-ssl-client-verified": "SUCCESS",
    "x-ssl-client-subject-dn": "CN=Ada Lovelace,emailAddress=ada@example.com",
    "x-ssl-client-san-email": "ada@example.com",
    "x-ssl-client-fingerprint": "ab".repeat(20),
  };
  const certUrl = (origin) => `${origin}/api/auth/cert?redirect=/chats`;
  await check("certificate sign-in returns to the public address", async () => {
    const response = await fetch(certUrl(UI), { headers: certificate, redirect: "manual" });
    expect(response.headers.get("location") === `${UI}/chats`, `location ${response.headers.get("location")}`);
    expect(response.headers.getSetCookie().length === 1, "no session cookie");
  });
  await check("a forged certificate sent straight to the backend is refused", async () => {
    const sealed = Object.fromEntries(Object.entries(certificate).map(([name, value]) => [`x-wayfinder-visitor-${name}`, value]));
    const response = await fetch(certUrl(BACKEND), { method: "POST", headers: { ...certificate, ...sealed }, redirect: "manual" });
    expect(response.status === 401, `status ${response.status}`);
    expect(response.headers.getSetCookie().length === 0, "a session was issued");
  });
  await check("sealed headers a visitor sends to the UI are dropped", async () => {
    const sealed = Object.fromEntries(Object.entries(certificate).map(([name, value]) => [`x-wayfinder-visitor-${name}`, value]));
    const response = await fetch(certUrl(UI), { method: "POST", headers: sealed, redirect: "manual" });
    expect(response.status === 401, `status ${response.status}`);
  });

  await check("malformed requests never end the backend", async () => {
    const before = (await state()).pid;
    const attacks = [
      ["GET /api/trpc/%E0%A4%A HTTP/1.1", "Host: x", "Connection: close"],
      ["GET /api/chat/%/stream HTTP/1.1", "Host: x", "Connection: close"],
      ["GET /api/trpc/user.me HTTP/1.1", "Host: x", "Cookie: better-auth.session_token=%E0%A4%A", "Connection: close"],
      ["GET /api/trpc/user.me HTTP/1.1", "Host: x", "Authorization: Bearer \x80\xff", "Connection: close"],
      ["GET /api/trpc/user.me HTTP/1.1", "Host: x", "X-Wayfinder-Visitor-X-Forwarded-For: ,,%,", "Connection: close"],
      ["GET /api/auth/cert HTTP/1.1", "Host: x", `X-Proof-Caller: ${secret}`, "X-Wayfinder-Visitor-X-Ssl-Client-Verified: SUCCESS", "X-Wayfinder-Visitor-X-Forwarded-For: 203.0.113.9", "X-Wayfinder-Visitor-X-Ssl-Client-Subject-Dn: %%%=,=", "Connection: close"],
      ["GET //evil.example/api/trpc HTTP/1.1", "Host: x", "Connection: close"],
      ["TRACE /api/auth/x HTTP/1.1", "Host: x", "Connection: close"],
      ["POST /api/trpc/user.me HTTP/1.1", "Host: x", "Transfer-Encoding: chunked", "", "ZZ"],
      ["GET /api/trpc/user.me HTTP/1.1", "Host: x", "Bad Header: 1"],
    ];
    const statuses = [];
    for (const port of [3101, 3100]) {
      for (const lines of attacks) statuses.push((await rawRequest(port, lines)).slice(9, 12) || "closed");
    }
    expect(backendExit === null && (await state()).pid === before, "the backend restarted or exited");
    expect((await fetch(meUrl(UI), { headers: { cookie } })).ok, "the backend stopped answering");
    return `statuses: ${statuses.join(" ")}`;
  });

  const init = { headers: { cookie } };
  await timeCalls(meUrl(UI), init, 100);
  await timeCalls(meUrl(BACKEND), init, 100);
  measurements.trpcCallDirectMs = await timeCalls(meUrl(BACKEND), init);
  measurements.trpcCallViaUiMs = await timeCalls(meUrl(UI), init);
  const oneChunk = "/api/proof/stream?chunks=1&everyMs=0";
  measurements.firstByteDirectMs = await timeCalls(`${BACKEND}${oneChunk}`);
  measurements.firstByteViaUiMs = await timeCalls(`${UI}${oneChunk}`);
  await silences;
  measurements.backendRssMb = rssMb(backend.pid);
  measurements.proofUiRssMb = rssMb(ui.pid);
  measurements.routeErrors = (await state()).routeErrors;
} finally {
  ui.kill();
  backend.kill();
}

for (const { name, ok, detail } of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
console.log(JSON.stringify(measurements, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
