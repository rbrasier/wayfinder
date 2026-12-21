// Run with: node --test scripts/node-runtime.test.mjs
//
// Regression guard for shipping on an end-of-life Node. The version is pinned in
// the image, every workflow and the API bundle, and Dependabot is told to leave
// Node majors alone, so nothing else notices when one is missed or goes stale.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

const rootDirectory = new URL("..", import.meta.url);
const readRepositoryFile = (path) => readFileSync(new URL(path, rootDirectory), "utf8");

// Node 20 ended on 2026-04-30. Raise this when 22 ends, on 2027-04-30:
// https://github.com/nodejs/Release
const OLDEST_SUPPORTED_MAJOR = 22;

const majorsIn = (text, pattern) => [...text.matchAll(pattern)].map((match) => Number(match[1]));

const imageMajors = majorsIn(readRepositoryFile("Dockerfile"), /^FROM node:(\d+)/gm);
const bundleMajors = majorsIn(
  readRepositoryFile("apps/api/esbuild.config.mjs"),
  /target: "node(\d+)"/g,
);
const engineMajors = majorsIn(
  JSON.parse(readRepositoryFile("package.json")).engines.node,
  /^>=(\d+)/g,
);
const lambdaMajors = majorsIn(
  readRepositoryFile("deploy/lambda/infra/wayfinder-lambda-stack.ts"),
  /(?:NODEJS_|target: "node)(\d+)/g,
);

const LAMBDA_JOB = "deploy-lambda";

const workflowPins = readdirSync(new URL(".github/workflows/", rootDirectory)).flatMap((file) => {
  let job = "";
  return readRepositoryFile(`.github/workflows/${file}`)
    .split("\n")
    .flatMap((line) => {
      job = line.match(/^ {2}([\w-]+):\s*$/)?.[1] ?? job;
      const major = line.match(/^\s+node-version:\s*["']?(\d+)/)?.[1];
      return major ? [{ file, job, major: Number(major) }] : [];
    });
});

describe("Node runtime", () => {
  it("runs nothing on an end-of-life Node", () => {
    const pins = [
      ...imageMajors,
      ...bundleMajors,
      ...engineMajors,
      ...lambdaMajors,
      ...workflowPins.map((pin) => pin.major),
    ];

    assert.deepEqual(
      pins.filter((major) => !(major >= OLDEST_SUPPORTED_MAJOR)),
      [],
    );
  });

  it("bundles and tests on the Node the image ships", () => {
    assert.equal(imageMajors.length, 1);
    assert.deepEqual(bundleMajors, imageMajors);

    const mismatched = workflowPins.filter(
      (pin) => pin.job !== LAMBDA_JOB && pin.major !== imageMajors[0],
    );
    assert.ok(workflowPins.length > 0);
    assert.deepEqual(mismatched, []);
  });

  it("tests the Lambda target on the Node its functions deploy on", () => {
    const lambdaJobMajors = workflowPins
      .filter((pin) => pin.job === LAMBDA_JOB)
      .map((pin) => pin.major);

    assert.equal(lambdaJobMajors.length, 1);
    assert.deepEqual([...new Set(lambdaMajors)], lambdaJobMajors);
  });
});
