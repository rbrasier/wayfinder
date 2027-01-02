export const tooManyRequestsResponse = (retryAfterMs: number): Response => {
  const retryAfterSeconds = Number.isFinite(retryAfterMs) ? Math.ceil(retryAfterMs / 1000) : 60;
  return new Response("Too many requests", {
    status: 429,
    headers: { "Retry-After": String(Math.max(1, retryAfterSeconds)) },
  });
};
