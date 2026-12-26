import { getIP } from "better-auth/api";

export interface VisitorAddressSource {
  // Addresses or CIDR ranges of the proxies in front of the app. Better Auth
  // believes a forwarded header with several addresses only when it can discount
  // the proxies in it; otherwise every visitor shares one sign-in rate limit.
  readonly trustedProxies?: readonly string[];
  // A header the platform always overwrites with the visitor's address, read in
  // place of X-Forwarded-For where the proxies' own addresses are not fixed.
  readonly clientIpHeader?: string;
}

export const UNKNOWN_VISITOR_ADDRESS = "unknown";

const IPV4_WITH_PORT = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/;

export const ipAddressOptions = (source: VisitorAddressSource) => ({
  trustedProxies: [...(source.trustedProxies ?? [])],
  ...(source.clientIpHeader ? { ipAddressHeaders: [source.clientIpHeader] } : {}),
});

const readAddress = (headers: Headers, source: VisitorAddressSource): string | null =>
  getIP(headers, { advanced: { ipAddress: ipAddressOptions(source) } });

// The address to count a visitor's requests under. Only the last entry of
// X-Forwarded-For comes from the proxy that called us; everything before it can
// be written by the visitor, and trusting it would let them pick a fresh address,
// and so a fresh allowance, for every request.
export const resolveVisitorAddress = (headers: Headers, source: VisitorAddressSource): string => {
  const isConfigured = Boolean(source.clientIpHeader) || Boolean(source.trustedProxies?.length);
  if (isConfigured) return readAddress(headers, source) ?? UNKNOWN_VISITOR_ADDRESS;

  const nearest = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  if (!nearest) return UNKNOWN_VISITOR_ADDRESS;

  const address = nearest.replace(IPV4_WITH_PORT, "$1");
  return readAddress(new Headers({ "x-forwarded-for": address }), {}) ?? UNKNOWN_VISITOR_ADDRESS;
};
