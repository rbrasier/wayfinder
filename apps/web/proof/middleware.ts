// The real app's matcher, so the proof runs under the same body handling.
export { middleware } from "../src/middleware";

export const config = {
  matcher: ["/login", "/register", "/admin/:path*", "/chats/:path*", "/chats", "/flows/:path*"],
};
