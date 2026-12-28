import { setResponseCookie } from "#api/lib/response-helpers";
import { randomBytes } from "crypto";
import { getContainer } from "#api/lib/container";
import { schema } from "@wayfinder/adapters";

export async function POST(req: Request): Promise<Response> {
  if (process.env.NODE_ENV !== "development") {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const { email } = (await req.json()) as { email: string };
  const container = getContainer();
  const { env, db, repos } = container;

  if (!env.ADMIN_SEED_EMAIL || email !== env.ADMIN_SEED_EMAIL) {
    return Response.json({ error: "Email not recognised" }, { status: 401 });
  }

  const userResult = await repos.users.findByEmail(email);
  if ("error" in userResult) {
    return Response.json({ error: "Database error looking up user." }, { status: 500 });
  }

  let user = userResult.data;
  if (!user) {
    const createResult = await repos.users.create({ email, isAdmin: true });
    if ("error" in createResult) {
      return Response.json({ error: "Failed to create admin user." }, { status: 500 });
    }
    user = createResult.data;
  }

  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  try {
    await db.insert(schema.core_sessions).values({
      user_id: user.id,
      token,
      expires_at: expiresAt,
    });
  } catch {
    return Response.json({ error: "Failed to create session." }, { status: 500 });
  }

  const response = Response.json({ ok: true });
  setResponseCookie(response, { name: "better-auth.session_token", value: token, expires: expiresAt });
  return response;
}
