// Why an OIDC sign-in did not complete.
//
// Better Auth sends a failed sign-in back to the errorCallbackURL with its own
// `error` code appended. The login page owns the wording, and the code itself
// is never rendered, so nothing from the URL is reflected into the page.

export const OIDC_SSO_PARAM = "sso";
export const OIDC_ERROR_CALLBACK_URL = `/login?${OIDC_SSO_PARAM}=oidc`;

const NO_ACCOUNT =
  "There is no Wayfinder account for your email address yet. Ask an administrator to create one, then sign in again.";

const UNVERIFIED_EMAIL =
  "Your sign-in provider has not verified your email address, so it cannot be matched to your Wayfinder account. Verify it with your provider, then sign in again.";

const MESSAGES: Record<string, string> = {
  signup_disabled: NO_ACCOUNT,
  account_not_linked: UNVERIFIED_EMAIL,
};

const FALLBACK = "Single sign-on did not complete. Try again, or ask an administrator if it keeps failing.";

export const oidcSignInErrorMessage = (sso: string | null, error: string | null): string | null => {
  if (sso !== "oidc" || !error) return null;
  // Own keys only: "constructor" or "__proto__" in the URL must not reach Object.prototype.
  return Object.hasOwn(MESSAGES, error) ? MESSAGES[error]! : FALLBACK;
};
