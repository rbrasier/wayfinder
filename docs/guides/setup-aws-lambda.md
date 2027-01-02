# AWS Lambda Deployment

This guide deploys Wayfinder to AWS with **no always-on web or worker compute**.
It is the counterpart to [`setup-aws.md`](setup-aws.md), which runs the same
application on ECS Fargate; the shape below is deliberately the same so you can
move between them.

**Read this before you choose it.** The container path in `setup-aws.md` is the
tested reference deployment — it is what CI builds and smoke-tests on every pull
request. This one is additive (ADR-056). CI builds and runs its functions too, but
**no release has yet been verified in a real AWS account**, so prove it in a test
account first. Choose it when the duty cycle makes a
24/7 Fargate pair poor value: a pilot, a demonstration tenant, an organisation
running a handful of sessions a week. Do not choose it if you need air-gapped or
local-model embeddings, which are not available here at all — see §7.

It is also **not fully serverless**. One small always-on service remains, for
the session event stream. That is a deliberate constraint, not a gap to be
patched: §7 explains it, and it is the first thing to weigh.

---

## What Wayfinder actually needs

The same four things as every other platform, plus one Lambda-specific note:

| Need | Why |
|---|---|
| **PostgreSQL 16 with pgvector** | Application data, and the knowledge-base vector index |
| **An S3-compatible object store** | Uploaded documents, templates, generated output |
| **Somewhere to run `web`, and something to tick the workers** | `web` is the Next.js app and the only thing users reach; the scheduler, retention and extraction workers are tick functions, so a schedule can drive them |
| **One public HTTPS origin** | Sign-in callbacks, the first-run `/setup` link, and links in notification emails are all built from it |
| **One always-on service for the session event stream** | The SSE route holds a long-lived Postgres `LISTEN`. On Lambda every open chat tab would pin a billed concurrent execution for up to 15 minutes and then drop. §7 |

---

## 1. Map the pieces to AWS services

| Wayfinder piece | AWS service |
|---|---|
| The UI (Next.js) | Lambda behind a Function URL in `RESPONSE_STREAM` mode, fronted by CloudFront. It holds no credentials and is outside the VPC |
| The backend | Lambda behind its own `RESPONSE_STREAM` Function URL, which refuses every caller but the UI |
| Scheduler tick | Lambda on an EventBridge rule (1 minute) |
| Extraction tick | Lambda on an EventBridge rule (1 minute) |
| Retention sweep | Lambda on an EventBridge rule (daily) |
| `migrate` | One-shot Lambda, invoked by the deploy pipeline before the new version serves |
| **Session events (SSE)** | **A small always-on Fargate or App Runner service**, routed via CloudFront |
| n8n webhook (`/v1/webhooks`) | Lambda running the Express app — the one route with outside ingress |
| PostgreSQL + pgvector | Amazon RDS for PostgreSQL 16, behind RDS Proxy |
| Object storage | Amazon S3 |
| Secrets | AWS Secrets Manager |
| AI provider | Amazon Bedrock, or the Anthropic / OpenAI / Mistral public APIs |
| Embeddings | A hosted provider only (§7) |

**API Gateway is not usable** in front of the web or chat paths. It cannot
stream, and it caps at 30 seconds against a turn that runs to roughly 300. Function
URLs with response streaming are the only viable front door.

The key the UI signs its requests with is a secret the stack creates and both
functions read, so there is nothing to create or copy (ADR-071). It is the only secret
the UI function may read.

---

## 2. Prerequisites

The CDK stack in `deploy/lambda` creates the functions, schedules, proxy and
CloudFront distribution. It does **not** create the database, the bucket, or
your secrets — those outlive any one deployment.

### RDS with pgvector

Create a PostgreSQL 16 instance as in [`setup-aws.md` §3](setup-aws.md). Its
database must be named `wayfinder`: the functions connect to that name. Then
enable the extension:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

Note two connection strings, not one. You need both:

- the **RDS Proxy** endpoint, for ordinary queries
- the **direct instance** endpoint, for `DATABASE_LISTEN_URL` (§5)

### The S3 bucket and its IAM user

Create the bucket as in [`setup-aws.md` §4](setup-aws.md). One thing differs
from what you may expect: **the storage adapter signs with a static access key
pair, not the function's execution role.** Create an IAM user with access to the
bucket and store its keys in Secrets Manager. Granting the execution role S3
access is not sufficient on its own.

### Secrets Manager

Create four secrets. The stack is given their ARNs, and each function reads the
ones it needs as it starts, so no value appears in a function's configuration.

| Secret | What it holds |
|---|---|
| Database | JSON with `username` and `password`. The secret RDS creates for you already has this shape. RDS Proxy uses it too |
| `LISTEN` URL | Plain text: the whole direct connection string, e.g. `postgresql://user:password@instance-endpoint:5432/wayfinder?sslmode=require`. Percent-encode special characters in the password |
| Scheduler tick | Plain text: the value itself, e.g. from `openssl rand -hex 32` |
| Application | JSON whose names are environment variables: `BETTER_AUTH_SECRET` and `SETTINGS_ENCRYPTION_KEY` are required. Add provider API keys, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` and any other setting from [`setup-aws.md` §6](setup-aws.md) here |

A variable set on the function itself wins over the same name in the application
secret. That includes the ones the stack sets (§4).

**After changing a secret, redeploy or update the functions.** A running function
keeps the values it started with, so until every instance has been replaced some
use the old value and some the new.

The functions, except the UI, run in the VPC's private subnets, which need a NAT gateway: they call
Secrets Manager and your AI provider.

### The always-on SSE service

Deploy the published container image as a small Fargate or App Runner service
running the `web` command, with the backend's variables from §4 and no public
ingress of its own. CloudFront routes `/api/sessions/*/events` to it. One task is
enough — this service carries only open event streams.

It is the full image, not `-ui`: CloudFront sends it visitors' requests directly,
so it has to check their sessions itself.

---

## 3. Deploy the stack

```bash
cd deploy/lambda
npm install                 # its own lockfile; do not run pnpm here
npm run build:web           # OpenNext build — required, and easy to forget
npx cdk bootstrap           # once per account and region
npx cdk deploy
```

The stack reads its inputs from the environment:

```bash
export CDK_DEFAULT_ACCOUNT=...          CDK_DEFAULT_REGION=eu-west-2
export WAYFINDER_VPC_ID=vpc-...
export WAYFINDER_DATABASE_SECRET_ARN=arn:aws:secretsmanager:...
export WAYFINDER_DATABASE_INSTANCE_ID=wayfinder-db
export WAYFINDER_DATABASE_ENDPOINT=wayfinder-db.abc123.eu-west-2.rds.amazonaws.com
export WAYFINDER_DATABASE_LISTEN_URL_SECRET_ARN=arn:aws:secretsmanager:...
export WAYFINDER_DOCUMENTS_BUCKET=wayfinder-documents
export WAYFINDER_APPLICATION_SECRET_ARN=arn:aws:secretsmanager:...
export WAYFINDER_SCHEDULER_TICK_SECRET_ARN=arn:aws:secretsmanager:...
export WAYFINDER_PUBLIC_BASE_URL=https://wayfinder.example.com
```

### Let the functions reach the database

The stack creates one security group for the functions and the proxy, and prints it
as `FunctionSecurityGroupId`. Allow it in on port 5432 in the database's own
security group. Until you do, migrations and every query time out.

### Run migrations before the new version serves traffic

This ordering is the whole reason migrations are a discrete command (ADR-047):

```bash
aws lambda invoke --function-name Wayfinder-MigrateFunction... /dev/stdout
```

Invoke it and **check that it succeeded** before pointing traffic at the new
version. Wayfinder does not refuse to serve against an unmigrated schema — it
starts, and then every query fails. A skipped migrate must be a failed pipeline
step, not something a user discovers.

The migrate function is safe to run repeatedly and safe to run concurrently:
instances serialise on a Postgres advisory lock, and an already-current database
is a no-op.

---

## 4. Environment variable mapping

The stack sets most of these. This is what they mean and which ones you must
supply.

| Variable | Value | Notes |
|---|---|---|
| `DATABASE_URL` | RDS **Proxy** endpoint | Built by each function from the database secret; the migrate function uses the direct endpoint |
| `DATABASE_LISTEN_URL` | **Direct** instance endpoint | From its secret, on the backend function only. The `LISTEN` subscription needs session mode, which RDS Proxy does not provide |
| `EMBEDDINGS_PROVIDER` | `openai`, `mistral` or `bedrock` | Mandatory here — see §7 |
| `MINIO_BUCKET` | Your bucket name | The adapter speaks S3; the name is historical |
| `MINIO_REGION` | The bucket's region | Required on real S3 |
| `MINIO_PATH_STYLE` | `false` | Path style is a MinIO-ism; real S3 signs virtual-hosted style |
| `MINIO_USE_SSL` | `true` | |
| `MINIO_ACCESS_KEY` / `MINIO_SECRET_KEY` | The IAM user's keys | Not the execution role |
| `SCHEDULER_TICK_SECRET` | A shared secret | Set by the stack on the scheduler tick function |
| `BETTER_AUTH_URL` | Your public origin | No trailing slash |
| `TRUSTED_PROXY_IPS` | Normally unset | The stack does not set it. Needed on the backend function only if its log says `Rate limiting could not determine a client IP` — see §8 |
| `SETTINGS_ENCRYPTION_KEY` | 64 hex chars | `openssl rand -hex 32` |

`RUN_MIGRATIONS_ON_START` does not apply here. It is read by the `start` script,
and OpenNext invokes the Next.js server handler directly, so that script never
runs. Migrations are the discrete step in §3 and nothing else.

---

## 5. First login and verification

Open your CloudFront domain. A fresh database lands on `/setup`, where you
create the first administrator and configure storage, the AI provider and mail —
exactly as in [`setup-aws.md` §9–10](setup-aws.md).

Then verify the pieces that are specific to this topology:

1. **A chat turn streams.** Tokens should appear progressively, not in one
   block. If the response arrives all at once, the Function URL is not in
   `RESPONSE_STREAM` mode.
2. **The session event stream stays open.** Open a chat and leave it. If it
   drops after a few minutes, CloudFront is routing `/api/sessions/*/events` to
   the UI function instead of the always-on service.
3. **A scheduled session fires.** Create one a few minutes out and confirm it
   advances — that proves the scheduler tick function is running.
4. **An extraction batch completes.** Upload a small batch and watch the `x of y`
   counter move.
5. **Admin → Settings → RAG Embeddings** shows the local provider **disabled**.
   That is correct here, and it is how you know the deployment knows what it is.

---

## 6. Cost shape

The point of this topology is that idle time is nearly free. What that leaves:

- **The always-on SSE service** is the floor. It bills continuously regardless of
  use.
- **Every open chat tab pins a billed concurrent execution** on that service for
  as long as it stays open. This is the cost that surprises people. Ten users
  with a tab open all day is ten concurrent connections all day.
- **Cold starts** are real. The first request after idle pays the bundle load;
  the backend function is the largest, and a page needs the UI function as well.
- **RDS and RDS Proxy** bill continuously. Neither scales to zero.
- **Cache misses cost database reads.** See §7.

---

## 7. Constraints you are accepting

These are properties of the topology, not defects awaiting a fix. Every one of
them is a reason someone should choose the container path instead.

### The session event stream needs always-on compute

`/api/sessions/[sessionId]/events` holds a long-lived connection backed by a
Postgres `LISTEN` subscription. Lambda's execution ceiling is 15 minutes, after
which the connection drops regardless of what the client is doing, and each warm
instance holds its own `LISTEN` connection.

Hence the hybrid. Making Wayfinder fully serverless means replacing the event bus
adapter and changing the browser's `EventSource` — a separate piece of work, not
a configuration option.

### Hosted embeddings only

This deployment ships without `onnxruntime-node`, which is what keeps cold starts
sane and allows a zip-based artefact. `EMBEDDINGS_PROVIDER` must be a hosted
provider — `openai`, `mistral` or `bedrock` (Titan v2). Embeddings use the key
saved for that provider under **Admin → Settings → AI provider**, falling back to
its environment variable, and the model is chosen in **RAG Embeddings**.

The application knows this about itself. The local option is **disabled** in
Admin → Settings, and the server rejects it even if the request is made
directly — so a well-meaning administrator cannot switch the deployment onto a
provider it cannot load.

**Air-gapped and local-model deployments must use the container path.** There is
no way to run them here.

### PDFs are read for text only

The native drawing library that pdf.js can use is not shipped. Reading a PDF's text
does not need it, and Wayfinder does nothing else with one here.

### Rate limits become per-instance

`InMemoryRateLimiter` is process-scoped. Across Lambda instances the effective
ceiling is `configured limit × concurrent instances`. Set the configured limit
accordingly, and treat it as a guard rail rather than a hard bound.

The same applies to the LLM concurrency semaphore, which stops bounding total
in-flight calls against your provider's rate limits. Budget enforcement is
unaffected — it is database-backed.

### Cache hit rates fall

The auth and permission caches barely warm across cold instances, so per-request
database reads are higher than on a container. Size the database with that in
mind; this topology hits that pressure earlier than a long-lived process does.

### Background extraction runs on a slower cadence

The worker's default tick is 5 seconds; EventBridge's floor is 60. An operator
watching a run is unaffected — the run screen drives the batch engine itself —
but a run left unattended drains roughly twelve times more slowly than on a
container.

### The connection budget is real

Lambda concurrency multiplied by pool size will exhaust RDS without a proxy,
which is why the stack puts one in front. The `LISTEN` connection is the
exception and must bypass it.

---

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| Chat responses arrive in one block, not progressively | The Function URL is in `BUFFERED` mode; it must be `RESPONSE_STREAM` |
| Chat streams cut off after about 15 minutes | The SSE route is being served by Lambda. Route `/api/sessions/*/events` to the always-on service |
| `LISTEN` fails, or session events never arrive | `DATABASE_LISTEN_URL` is pointing at the proxy. It must use the direct instance endpoint — RDS Proxy has no session mode |
| `remaining connection slots are reserved` under load | Functions are bypassing RDS Proxy, or the pool size per instance is too high for your concurrency ceiling |
| A function fails with `Could not read the secret in …` | The message names the variable and the reason. An access error means the ARN is wrong; a timeout means the private subnets have no route to Secrets Manager |
| Migrations or queries time out | The database's security group does not allow the stack's `FunctionSecurityGroupId` in on 5432 (§3) |
| `password authentication failed` or `This RDS proxy has no credentials for the role` | The database secret's `username` and `password` do not match a database login |
| Web app answers but every query fails | Migrations were never run for this version. Invoke the migrate function (§3) |
| Scheduled sessions never fire | Read the scheduler tick function's log: a failed tick is a failed invocation, with the reason |
| Pages say "Backend refused the connection" | The UI and backend functions started with different signing keys, which happens if the secret was changed between them. Redeploy or update both functions |
| Embedding calls fail with "not available in this deployment" | The stored provider is `local`, which this artefact cannot load. Switch to a hosted provider in Admin → Settings, then re-index |
| The local embeddings option is greyed out | Correct and expected. See §7 |
| First request after idle is slow | Cold start. Provisioned concurrency on the UI and backend functions trades cost for latency |
| `cdk deploy` fails on a missing asset directory | `npm run build:web` was not run, so there is no OpenNext output to package |
| "Too many requests" when several people sign in at once, and the backend function log says `Rate limiting could not determine a client IP` | The app cannot tell visitors from proxies, so they share one sign-in limit. Add `TRUSTED_PROXY_IPS` to the backend function's environment, listing your proxies' addresses or CIDR ranges. For CloudFront, use the ranges in the managed prefix lists `com.amazonaws.global.cloudfront.origin-facing` and `com.amazonaws.global.ipv6.cloudfront.origin-facing` |
| Storage test fails with a signing or region error | Set `MINIO_PATH_STYLE=false` and `MINIO_REGION` to the bucket's region |

---

## Upgrading to 0.42.0

The stack's shape changes: the single web function becomes a UI function and a backend
function, and the scheduler tick becomes a function instead of an EventBridge call to
the public address. The inputs are the same, and `npm run build:web` followed by
`npx cdk deploy` makes the change. If you set variables on the web function by hand,
such as `TRUSTED_PROXY_IPS`, move them to the backend function: the UI refuses to start
while it holds a credential.

---

## Alternatives

- **ECS Fargate** — [`setup-aws.md`](setup-aws.md). The tested reference
  deployment, and the right default unless the duty cycle argues otherwise.
- **EC2 with Docker Compose** — the smallest footprint: one instance running
  `docker-compose.prod.yml`. Fine for a pilot, but you own patching and backups.
- **Azure Container Apps** — [`setup-azure.md`](setup-azure.md).

## Document signatures

The built-in PDF converter and signature engine run as child processes of the
backend (ADR-069), which Lambda cannot host. On this topology, set both to
**External** in **Settings → Signatures → PDF signatures** and point them at a
Gotenberg service and a `ghcr.io/rbrasier/wayfinder-dss` sidecar you run
elsewhere (for example on ECS). Attestation-only installs need neither. See
[document-signatures.md](document-signatures.md).
