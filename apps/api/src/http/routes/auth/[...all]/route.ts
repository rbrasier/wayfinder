import { getContainer } from "#api/lib/container";
import { tooManyRequestsResponse } from "#api/lib/rate-limit";

export async function GET(request: Request) {
  const auth = await getContainer().getAuth();
  return auth.handler(request);
}

export async function POST(request: Request) {
  const container = getContainer();

  // Throttle auth POSTs (sign-in/up/out) per IP to blunt credential stuffing and
  // brute-force attempts. On a limiter failure, fail open — never lock auth out.
  const ip = container.getVisitorAddress(request.headers);
  const decision = await container.services.authRateLimiter.consume(`auth:${ip}`);
  if (!decision.error && !decision.data.allowed) {
    return tooManyRequestsResponse(decision.data.retryAfterMs);
  }

  const auth = await container.getAuth();
  return auth.handler(request);
}
