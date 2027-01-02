import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { computeFingerprint, repositoryRoot } from "./fingerprint.js";
import { findContractProblem, nextContract, parseContract, renderContract, type ContractVersion } from "./contract-version.js";

const CONTRACT_FILE = "packages/shared/src/api-contract.ts";
const contractPath = join(repositoryRoot, CONTRACT_FILE);

const readContractAt = (revision: string): ContractVersion | null => {
  try {
    const source = execFileSync("git", ["show", `${revision}:${CONTRACT_FILE}`], {
      cwd: repositoryRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return parseContract(source);
  } catch {
    // The revision predates the contract, or is not in this clone.
    return null;
  }
};

const readCurrent = (): ContractVersion => {
  const current = parseContract(readFileSync(contractPath, "utf8"));
  if (!current) throw new Error(`${CONTRACT_FILE} is not in the generated format.`);
  return current;
};

const update = (): void => {
  const current = readCurrent();
  const next = nextContract(computeFingerprint(), current, readContractAt("HEAD"));
  writeFileSync(contractPath, renderContract(next));
  console.log(`API_CONTRACT is ${next.contract}${next.contract === current.contract ? "" : `, was ${current.contract}`}.`);
};

const check = (): void => {
  // Set by GitHub on a pull request. Elsewhere only staleness is checked: a clone
  // cannot say which branch its work will merge into.
  const baseBranch = process.env.GITHUB_BASE_REF;
  const base = baseBranch ? readContractAt(`origin/${baseBranch}`) : null;
  const problem = findContractProblem(computeFingerprint(), readCurrent(), base);
  if (!problem) return;
  console.error(problem);
  process.exitCode = 1;
};

if (process.argv[2] === "update") update();
else check();
