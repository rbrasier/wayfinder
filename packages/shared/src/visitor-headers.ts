// The headers that say who a visitor is: their address, and the certificate a
// mTLS proxy verified for them. The UI passes them to the backend under a sealed
// name because a load balancer between the two may append to or overwrite the
// originals, and rate limits and certificate sign-in both rely on them (ADR-071 §3).
export const VISITOR_HEADER_PREFIX = "x-wayfinder-visitor-";
const CERTIFICATE_PREFIX = "x-ssl-client-";
const ADDRESS_HEADERS: ReadonlySet<string> = new Set([
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
  "x-real-ip",
]);

const identifiesVisitor = (name: string): boolean =>
  ADDRESS_HEADERS.has(name) || name.startsWith(CERTIFICATE_PREFIX);

export const sealVisitorHeaders = (headers: Headers): Headers => {
  const sealed = new Headers();
  headers.forEach((value, name) => {
    // Only the UI may write these, so one arriving from outside is a forgery.
    if (name.startsWith(VISITOR_HEADER_PREFIX)) return;
    sealed.append(identifiesVisitor(name) ? `${VISITOR_HEADER_PREFIX}${name}` : name, value);
  });
  return sealed;
};

export const restoreVisitorHeaders = (headers: Headers, isTrustedCaller: boolean): Headers => {
  const restored = new Headers();
  headers.forEach((value, name) => {
    if (identifiesVisitor(name)) return;
    if (!name.startsWith(VISITOR_HEADER_PREFIX)) {
      restored.append(name, value);
      return;
    }
    if (isTrustedCaller) restored.append(name.slice(VISITOR_HEADER_PREFIX.length), value);
  });
  return restored;
};
