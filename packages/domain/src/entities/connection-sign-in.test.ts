import { describe, expect, it } from "vitest";
import { validateCustomHeaders, validateOAuthClientSettings } from "./connection-sign-in";

const RESERVED = ["host", "content-length", "content-type", "accept"];

describe("validateCustomHeaders", () => {
  it("accepts ordinary headers and trims names", () => {
    const result = validateCustomHeaders({ " X-Api-Key ": "abc", "X-Tenant": "gov" }, false, RESERVED);

    expect(result.data).toEqual({ "X-Api-Key": "abc", "X-Tenant": "gov" });
  });

  it("refuses a header name with characters outside an HTTP token", () => {
    expect(validateCustomHeaders({ "Bad Header": "x" }, false, RESERVED).error?.code).toBe(
      "VALIDATION_FAILED",
    );
  });

  it("refuses the reserved headers, whatever their case", () => {
    for (const name of ["Host", "content-length", "Content-Type", "ACCEPT"]) {
      expect(validateCustomHeaders({ [name]: "x" }, false, RESERVED).error?.message).toContain(name);
    }
  });

  it("refuses Authorization only when a bearer token is also set", () => {
    expect(validateCustomHeaders({ Authorization: "Basic abc" }, false, RESERVED).data).toEqual({
      Authorization: "Basic abc",
    });
    expect(validateCustomHeaders({ authorization: "Basic abc" }, true, RESERVED).error?.code).toBe(
      "VALIDATION_FAILED",
    );
  });

  it("refuses an empty name or a value carrying a line break", () => {
    expect(validateCustomHeaders({ " ": "x" }, false, RESERVED).error).toBeDefined();
    expect(validateCustomHeaders({ "X-Key": "a\r\nInjected: 1" }, false, RESERVED).error).toBeDefined();
  });
});

describe("validateOAuthClientSettings", () => {
  const complete = {
    tokenUrl: " https://login.example.com/oauth2/token ",
    clientId: " wayfinder-service ",
    clientSecret: " s3cret ",
  };

  it("accepts complete settings, trims them and defaults to HTTP Basic client authentication", () => {
    const result = validateOAuthClientSettings(complete, false);

    expect(result.data).toEqual({
      settings: {
        tokenUrl: "https://login.example.com/oauth2/token",
        clientId: "wayfinder-service",
        scope: null,
        audience: null,
        clientAuthMethod: "client_secret_basic",
      },
      clientSecret: "s3cret",
    });
  });

  it("keeps scope, audience and a form-body auth method when given, and blanks read as unset", () => {
    const withExtras = validateOAuthClientSettings(
      { ...complete, scope: " api.read api.write ", audience: "https://api.example.com", clientAuthMethod: "client_secret_post" },
      false,
    );
    expect(withExtras.data?.settings).toMatchObject({
      scope: "api.read api.write",
      audience: "https://api.example.com",
      clientAuthMethod: "client_secret_post",
    });

    const withBlanks = validateOAuthClientSettings({ ...complete, scope: "  ", audience: "" }, false);
    expect(withBlanks.data?.settings).toMatchObject({ scope: null, audience: null });
  });

  it("rejects a token URL that is not http(s)", () => {
    const result = validateOAuthClientSettings({ ...complete, tokenUrl: "ftp://login.example.com/token" }, false);
    expect(result.error?.code).toBe("VALIDATION_FAILED");
  });

  it("requires a client ID", () => {
    const result = validateOAuthClientSettings({ ...complete, clientId: "  " }, false);
    expect(result.error?.code).toBe("VALIDATION_FAILED");
  });

  it("requires a client secret when none is stored yet", () => {
    const result = validateOAuthClientSettings({ ...complete, clientSecret: " " }, false);
    expect(result.error?.code).toBe("VALIDATION_FAILED");
  });

  it("keeps the stored client secret when the field is left blank", () => {
    const result = validateOAuthClientSettings({ ...complete, clientSecret: "" }, true);
    expect(result.data).toBeDefined();
    expect(result.data?.clientSecret).toBeUndefined();
  });

  it("rejects an unknown client authentication method", () => {
    const result = validateOAuthClientSettings(
      { ...complete, clientAuthMethod: "private_key_jwt" as never },
      false,
    );
    expect(result.error?.code).toBe("VALIDATION_FAILED");
  });
});
