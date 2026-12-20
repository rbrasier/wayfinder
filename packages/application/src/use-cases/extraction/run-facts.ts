import type { ExtractionField, ExtractionRecord } from "@wayfinder/domain";

// Models miscount when they tally a long digest themselves (a total that is off
// by a few, or a count that disagrees with the names listed after it). The
// narrative is given these counts, computed here, and told to use them rather than count.

// A multiple-choice answer is stored as text ("North, South"). Each option is
// matched as a whole phrase, longest first, so an option whose own name holds a
// separator ("Research and Development") is not split apart. What is left once
// the matches and the separators between them are removed is another answer.
const escapeForRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SEPARATORS = /,|;|\n|\band\b/g;

const matchOptions = (value: string, options: string[], multiple: boolean): { matched: string[]; other: boolean } => {
  const answer = value.trim().toLowerCase();
  if (answer.length === 0) return { matched: [], other: false };
  if (!multiple) {
    const matched = options.filter((option) => option.toLowerCase() === answer);
    return { matched, other: matched.length === 0 };
  }

  let remaining = answer;
  const matched: string[] = [];
  for (const option of [...options].sort((first, second) => second.length - first.length)) {
    const phrase = new RegExp(`(^|[^a-z0-9])${escapeForRegExp(option.toLowerCase())}(?=$|[^a-z0-9])`);
    if (!phrase.test(remaining)) continue;
    matched.push(option);
    remaining = remaining.replace(phrase, "$1,");
  }
  const other = remaining.replace(SEPARATORS, " ").trim().length > 0;
  return { matched: options.filter((option) => matched.includes(option)), other };
};

const optionCounts = (field: ExtractionField, records: ExtractionRecord[]): string[] => {
  const options = field.field.options ?? [];
  const multiple = field.field.multiple === true;
  const namesByOption = new Map(options.map((option) => [option, [] as string[]]));
  const other: string[] = [];
  for (const record of records) {
    const value = record.fields.find((candidate) => candidate.key === field.field.key)?.value ?? "";
    const answer = matchOptions(value, options, multiple);
    for (const option of answer.matched) namesByOption.get(option)!.push(record.label);
    if (answer.other) other.push(record.label);
  }
  const lines = options.map((option) => {
    const names = namesByOption.get(option)!;
    return `  - ${option}: ${names.length}${names.length > 0 ? ` (${names.join("; ")})` : ""}`;
  });
  if (other.length > 0) lines.push(`  - another answer: ${other.length} (${other.join("; ")})`);
  return lines;
};

export const runFacts = (fields: ExtractionField[], records: ExtractionRecord[]): string => {
  const lines = [`Records: ${records.length}`];
  for (const field of fields) {
    const filled = records.filter((record) =>
      (record.fields.find((candidate) => candidate.key === field.field.key)?.value ?? "").trim().length > 0,
    ).length;
    lines.push(`${field.field.label}: given by ${filled} of ${records.length}`);
    if ((field.field.options?.length ?? 0) > 0) lines.push(...optionCounts(field, records));
  }
  return lines.join("\n");
};
