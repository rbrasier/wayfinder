# Stage 1 proof — not shipped

Runs the application routes, unmoved, on Express behind the forwarder in a
separate Next.js process. Deleted in stage 3 of
`frontend-backend-separation.phase.md`, once the routes really move.

- `backend.ts` — mounts the route files in `apps/web/src/app/api` through
  `src/http/web-handler.ts`, plus a few `/api/proof/*` routes for timing.
- `../../web/proof` — a minimal Next.js app that runs the real forwarder.
- `run.mjs` — starts both, checks each stage 1 claim, prints measurements.

Needs Postgres (migrated) and S3-compatible storage; see `/e2e-cc-web` steps 1–2.
Then, with that recipe's environment set:

```bash
node apps/api/proof/run.mjs          # about 75 seconds
node apps/api/proof/run.mjs --long   # adds a 5½-minute stream
```
