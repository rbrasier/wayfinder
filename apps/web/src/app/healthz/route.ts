export const dynamic = "force-dynamic";

// Says only that this process is up. A load balancer that also checked the backend
// would remove every healthy UI server while the backend restarts (ADR-071). The
// backend's own check is /health.
export const GET = (): Response => Response.json({ status: "ok" });
