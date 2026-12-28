import { describe, expect, it } from "vitest";
import { redirectTo, setResponseCookie } from "./response-helpers";

describe("redirectTo", () => {
  it("sends the browser on, and still accepts cookies", () => {
    const response = redirectTo("https://wayfinder.example/chats");
    setResponseCookie(response, { name: "a", value: "1" });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://wayfinder.example/chats");
    expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/; HttpOnly; SameSite=Lax"]);
  });
});

describe("setResponseCookie", () => {
  it("writes every attribute, and encodes a value that would break the header", () => {
    const response = Response.json({});

    setResponseCookie(response, {
      name: "ticket",
      value: "a;b=c",
      secure: true,
      expires: new Date("2030-01-02T03:04:05Z"),
      maxAgeSeconds: 0,
    });

    expect(response.headers.getSetCookie()).toEqual([
      "ticket=a%3Bb%3Dc; Path=/; Expires=Wed, 02 Jan 2030 03:04:05 GMT; Max-Age=0; Secure; HttpOnly; SameSite=Lax",
    ]);
  });
});
