export type ResultSupplier =
  | { kind: "agent"; name: string; classification: "internal" | "external" }
  | { kind: "person"; name: string | null; noResultReason?: string };

// Who gave an AI task's result, for its card. Null when Wayfinder's AI did.
export const supplierLine = (supplier: ResultSupplier | null): string | null => {
  if (!supplier) return null;
  if (supplier.kind === "person" && supplier.noResultReason) {
    return `${supplier.name ?? "A person"} continued without a result: ${supplier.noResultReason}`;
  }
  if (supplier.kind === "person") return `Entered by ${supplier.name ?? "a person"}`;
  return `From ${supplier.name} (${supplier.classification} agent)`;
};
