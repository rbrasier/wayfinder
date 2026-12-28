import ts from "typescript";

export interface TypeProbe {
  // Need not exist on disk; imports in the source resolve relative to it.
  readonly probePath: string;
  readonly probeSource: string;
  readonly compilerOptions: ts.CompilerOptions;
}

// Written by name: their members are the platform's, not ours, and vary by version.
const OPAQUE_NAMES: ReadonlySet<string> = new Set([
  "Date", "Buffer", "Uint8Array", "ArrayBuffer", "Blob", "File", "FormData", "ReadableStream", "URL", "Error",
]);
const CONTAINER_NAMES: ReadonlySet<string> = new Set([
  "Promise", "Map", "Set", "ReadonlyMap", "ReadonlySet", "AsyncIterable", "AsyncIterableIterator", "AsyncGenerator",
]);

// The compiler names a symbol-keyed member `__@iterator@123`, where the number depends
// on how many files it read first.
const nameOf = (property: ts.Symbol): string => property.name.replace(/^(__@.+)@\d+$/, "$1");

const createProbeProgram = (probe: TypeProbe): ts.Program => {
  const options = { ...probe.compilerOptions, noEmit: true, skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const { fileExists, getSourceFile, readFile } = host;
  host.fileExists = (path) => path === probe.probePath || fileExists(path);
  host.readFile = (path) => (path === probe.probePath ? probe.probeSource : readFile(path));
  host.getSourceFile = (path, target, ...rest) =>
    path === probe.probePath
      ? ts.createSourceFile(path, probe.probeSource, target)
      : getSourceFile(path, target, ...rest);
  return ts.createProgram([probe.probePath], options, host);
};

class TypeWriter {
  // Position in the stack, not name, identifies a repeat, so renames do not count.
  private readonly open: ts.Type[] = [];

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly location: ts.Node,
  ) {}

  write(type: ts.Type, path: string): string {
    if (type.flags & ts.TypeFlags.Any) throw new Error(`${path} is \`any\`, so changes to it would go unnoticed.`);
    if (type.isUnion()) return this.writeMembers(type.types, " | ", path);
    if (type.isIntersection() && !(type.flags & ts.TypeFlags.Object) && type.types.some((part) => !(part.flags & ts.TypeFlags.Object))) {
      return this.writeMembers(type.types, " & ", path);
    }
    if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return this.checker.typeToString(type);

    const repeatedAt = this.open.indexOf(type);
    if (repeatedAt !== -1) return `recursive(${this.open.length - repeatedAt})`;
    this.open.push(type);
    const written = this.writeObject(type, path);
    this.open.pop();
    return written;
  }

  private writeMembers(types: readonly ts.Type[], separator: string, path: string): string {
    return `(${types.map((member) => this.write(member, path)).sort().join(separator)})`;
  }

  private writeObject(type: ts.Type, path: string): string {
    const typeArguments = this.checker.getTypeArguments(type as ts.TypeReference);
    if (this.checker.isTupleType(type)) {
      return `[${typeArguments.map((member, index) => this.write(member, `${path}[${index}]`)).join(", ")}]`;
    }
    if (this.checker.isArrayType(type)) return `${this.write(typeArguments[0]!, `${path}[]`)}[]`;

    const name = type.getSymbol()?.name ?? "";
    if (OPAQUE_NAMES.has(name)) return name;
    if (CONTAINER_NAMES.has(name)) {
      return `${name}<${typeArguments.map((member) => this.write(member, `${path}<>`)).join(", ")}>`;
    }
    // Functions cannot cross the wire; one here is a type's own method.
    if (type.getCallSignatures().length > 0) return "function";
    return this.writeProperties(type, path);
  }

  private writeProperties(type: ts.Type, path: string): string {
    const properties = this.checker.getPropertiesOfType(type).map((property) => {
      const optional = property.flags & ts.SymbolFlags.Optional ? "?" : "";
      const propertyType = this.checker.getTypeOfSymbolAtLocation(property, this.location);
      return `${nameOf(property)}${optional}: ${this.write(propertyType, `${path}.${property.name}`)}`;
    });
    const indexes = this.checker
      .getIndexInfosOfType(type)
      .map((info) => `[${this.write(info.keyType, path)}]: ${this.write(info.type, `${path}[key]`)}`);
    return `{ ${[...properties, ...indexes].sort().join("; ")} }`;
  }
}

/**
 * Every type alias the probe exports, spelled out in full, down to the fields of the
 * types it refers to. Printing a type's name instead would hide a changed domain
 * entity (ADR-072 §3).
 */
export const describeTypes = (probe: TypeProbe): Record<string, string> => {
  const program = createProbeProgram(probe);
  const source = program.getSourceFile(probe.probePath);
  if (!source) throw new Error(`Could not read ${probe.probePath}.`);

  const [problem] = program.getSemanticDiagnostics(source);
  if (problem) throw new Error(ts.flattenDiagnosticMessageText(problem.messageText, "\n"));

  const checker = program.getTypeChecker();
  const aliases = source.statements.filter(ts.isTypeAliasDeclaration);
  return Object.fromEntries(
    aliases.map((alias) => {
      const name = alias.name.text;
      return [name, new TypeWriter(checker, alias).write(checker.getTypeAtLocation(alias), name)];
    }),
  );
};
