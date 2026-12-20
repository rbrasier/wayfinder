// Repairs for structured output the model got almost right. The AI SDK hands the
// raw text here once parsing or schema validation fails; returning null lets the
// original error stand. Each repair is deliberately narrow so a genuinely wrong
// answer is still rejected by the schema.
//
// Near misses these repair:
// - the object nested one level down, e.g. {"parameters": {...}}, losing a
//   readiness cross-check;
// - a number where a text field was expected (a document version of 0.1), which
//   threw away an entire document.

const ENVELOPE_KEYS = new Set(["parameters", "input", "arguments", "properties", "json"]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export const unwrapToolEnvelope = async ({ text }: { text: string }): Promise<string | null> => {
  const parsed = parseJson(text);
  if (!isPlainObject(parsed)) return null;

  const keys = Object.keys(parsed);
  if (keys.length !== 1 || !ENVELOPE_KEYS.has(keys[0]!)) return null;

  const inner = parsed[keys[0]!];
  return isPlainObject(inner) ? JSON.stringify(inner) : null;
};

interface ValidationIssue {
  code?: string;
  expected?: string;
  path?: PropertyKey[];
  errors?: ValidationIssue[][];
}

// Paths whose value the schema wanted as a string but got as a number or boolean.
// A union (text, or a list of rows) reports each alternative's issues under
// `errors`, with paths relative to the union; the alternative to repair is the
// one whose every issue is such a near miss.
const scalarToTextPaths = (issues: ValidationIssue[], value: unknown, base: PropertyKey[] = []): PropertyKey[][] | null => {
  const paths: PropertyKey[][] = [];
  for (const issue of issues) {
    const path = [...base, ...(issue.path ?? [])];
    if (issue.code === "invalid_type" && issue.expected === "string") {
      const found = valueAt(value, path);
      if (typeof found !== "number" && typeof found !== "boolean") return null;
      paths.push(path);
      continue;
    }
    if (issue.code === "invalid_union" && issue.errors) {
      const repairable = issue.errors
        .map((alternative) => scalarToTextPaths(alternative, value, path))
        .find((alternative): alternative is PropertyKey[][] => alternative !== null && alternative.length > 0);
      if (!repairable) return null;
      paths.push(...repairable);
      continue;
    }
    return null;
  }
  return paths;
};

const valueAt = (root: unknown, path: PropertyKey[]): unknown =>
  path.reduce<unknown>((node, key) => (node as Record<PropertyKey, unknown> | undefined)?.[key], root);

const setAt = (root: unknown, path: PropertyKey[], next: unknown): void => {
  const parent = valueAt(root, path.slice(0, -1)) as Record<PropertyKey, unknown>;
  parent[path[path.length - 1]!] = next;
};

const issuesOf = (error: unknown): ValidationIssue[] => {
  const cause = (error as { cause?: { issues?: ValidationIssue[] } } | undefined)?.cause;
  return Array.isArray(cause?.issues) ? cause.issues : [];
};

export const coerceScalarsToText = async ({ text, error }: { text: string; error?: unknown }): Promise<string | null> => {
  const parsed = parseJson(text);
  if (parsed === undefined) return null;

  const paths = scalarToTextPaths(issuesOf(error), parsed);
  if (!paths || paths.length === 0) return null;

  for (const path of paths) {
    if (path.length === 0) return null;
    setAt(parsed, path, String(valueAt(parsed, path)));
  }
  return JSON.stringify(parsed);
};

// The AI SDK allows one repair per call, so the repairs are tried in turn.
export const repairStructuredOutput = async (options: { text: string; error?: unknown }): Promise<string | null> =>
  (await unwrapToolEnvelope(options)) ?? (await coerceScalarsToText(options));
