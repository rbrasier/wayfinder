// Where the browser goes after sign-out. Better Auth returns the provider's
// end-session URL for an account that signed in through OIDC; anything else,
// or anything that is not plain http(s), lands on the login page.
export const signOutDestination = (result: { url?: string | undefined } | null): string => {
  if (!result?.url) return "/login";
  try {
    const { protocol } = new URL(result.url);
    return protocol === "https:" || protocol === "http:" ? result.url : "/login";
  } catch {
    return "/login";
  }
};
