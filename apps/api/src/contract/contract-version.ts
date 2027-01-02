export interface ContractVersion {
  readonly contract: number;
  readonly fingerprint: string;
}

const UPDATE_HINT = "Run `pnpm contract:update` and commit the result.";

export const renderContract = ({ contract, fingerprint }: ContractVersion): string =>
  `// Written by \`pnpm contract:update\`; do not edit by hand, except to raise the number
// for a change of meaning that leaves every type the same (ADR-072).
//
// API_CONTRACT rises by one whenever what the UI and backend say to each other
// changes. The two refuse to work together unless their numbers are equal.
export const API_CONTRACT: number = ${contract};
export const API_FINGERPRINT = "${fingerprint}";
`;

export const parseContract = (source: string): ContractVersion | null => {
  const contract = /API_CONTRACT(?:: number)? = (\d+);/.exec(source)?.[1];
  const fingerprint = /API_FINGERPRINT = "([^"]*)";/.exec(source)?.[1];
  if (contract === undefined || fingerprint === undefined) return null;
  return { contract: Number(contract), fingerprint };
};

export const nextContract = (
  fingerprint: string,
  current: ContractVersion,
  base: ContractVersion | null,
): ContractVersion => {
  const baseline = base ?? current;
  if (fingerprint === baseline.fingerprint) return { ...current, fingerprint };
  return { contract: Math.max(current.contract, baseline.contract + 1), fingerprint };
};

export const findContractProblem = (
  fingerprint: string,
  current: ContractVersion,
  base: ContractVersion | null,
): string | null => {
  if (fingerprint !== current.fingerprint) {
    return `The interface between the UI and backend changed. ${UPDATE_HINT}`;
  }
  if (base && fingerprint !== base.fingerprint && current.contract <= base.contract) {
    return `The interface changed since the base branch, but API_CONTRACT is still ${current.contract}. ${UPDATE_HINT}`;
  }
  return null;
};
