export interface ResponseCookie {
  readonly name: string;
  readonly value: string;
  readonly secure?: boolean;
  readonly expires?: Date;
  readonly maxAgeSeconds?: number;
}

// Every cookie the backend sets itself is for the whole app and unreadable to scripts.
export const setResponseCookie = (response: Response, cookie: ResponseCookie): void => {
  const attributes = [
    `${cookie.name}=${encodeURIComponent(cookie.value)}`,
    "Path=/",
    cookie.expires ? `Expires=${cookie.expires.toUTCString()}` : null,
    cookie.maxAgeSeconds === undefined ? null : `Max-Age=${cookie.maxAgeSeconds}`,
    cookie.secure ? "Secure" : null,
    "HttpOnly",
    "SameSite=Lax",
  ];
  response.headers.append("set-cookie", attributes.filter((attribute) => attribute !== null).join("; "));
};

// Not Response.redirect: its headers cannot be changed, so a cookie could not be added.
export const redirectTo = (url: string | URL): Response =>
  new Response(null, { status: 302, headers: { location: String(url) } });
