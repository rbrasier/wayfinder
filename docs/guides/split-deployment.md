# Running the UI and the backend separately

By default Wayfinder's `web` command runs everything a visitor needs in one
container. This guide is for operators whose policy says that nothing facing users
may hold the keys to the data. It splits `web` into two:

| | UI | Backend |
|---|---|---|
| Image | `ghcr.io/rbrasier/wayfinder:<version>-ui` | `ghcr.io/rbrasier/wayfinder:<version>` |
| Command | `web` | `api` |
| Reached by | Everyone | The UI only (and n8n, if you use its callback) |
| Holds | The backend's address and one shared secret | The database, storage, AI, mail and sign-in credentials |

If you have no such requirement, stay with the default. It is one thing fewer to run,
and it works the same for users.

## What this protects, and what it does not

Someone who breaks into the UI server finds no database address, no encryption key and
no provider key, and the network gives them no route to the database.

They can still see and change what passes through that server while they are there:
the pages, files and sessions of the people using it, administrators included. The
split limits what is lost and for how long. It does not make a compromised UI safe.

## Set it up

On one host, [`docker-compose.split.yml`](../../docker-compose.split.yml) does all of
this. Elsewhere, run two services:

**The UI**

| Variable | Value |
|---|---|
| `BACKEND_URL` | The backend's address, e.g. `https://backend.internal:3001` |
| `UI_BACKEND_SECRET` | From `openssl rand -hex 32`, the same on both |

Nothing else is needed. If any of the backend's credentials is present, the UI names
it and refuses to start.

**The backend** takes every variable the `web` and `api` services have today, plus the
same `UI_BACKEND_SECRET`. `BETTER_AUTH_URL` stays the address people type, which is now
the UI's. `WEB_BASE_URL` is no longer used. The one container also runs the scheduler
and the other background work, so there is no separate `api` service.

Things to get right:

- **Use `https://` for `BACKEND_URL` unless both are on one private network.** The UI
  passes on each visitor's session.
- **Close the backend to everything except the UI.** It refuses requests the UI did
  not sign, but it should not be reachable in the first place. The exceptions are
  `/health`, for monitoring, and `/v1/webhooks`, if you use the n8n callback.
- **Allow long, streamed responses between the two.** A chat turn can run for five
  minutes. A load balancer in between must not buffer, and needs an idle timeout above
  `SSE_HEARTBEAT_MS` (25 seconds by default).
- **Give the backend 30 seconds to stop**, so that running chat turns can finish.
- **Mount certificates on the backend.** Trust anchors for signatures
  (`/app/trust`) are read there, not by the UI.
- **Put `TRUSTED_PROXY_IPS` and `PKI_TRUSTED_PROXY_IPS` on the backend.** They still
  describe the proxies in front of the UI.
- **Keep both clocks right.** A request signed more than a minute away from the
  backend's time is refused.

Check the UI with `/healthz`, which says only that the UI is running, and the backend
with `/health`. Do not make the UI's health depend on the backend's: a restarting
backend would then take every UI server out of service.

The first-run `/setup` link is printed in the backend's log.

### Mutual TLS

Wayfinder does not do mutual TLS itself. If your policy asks for it between the two,
put a proxy or service mesh beside each half. The UI's signature does not cover the host
name, so a proxy in between should not disturb it, but we have not tested this. Built-in
support is a possible future addition.

## Upgrading

Use the same version for both. If the two do not understand each other, pages say
**“Versions don’t match”** and nothing is processed until they do; no data is at risk. Many
releases do not change what the two say to each other, and those run side by side.

1. Run `migrate` on the new image, as in [upgrading.md](upgrading.md).
2. Replace the backend and the UI together.

To change `UI_BACKEND_SECRET`, change it on both and restart both. People stay signed
in.

## When something is wrong

| What people see | Meaning | Look at |
|---|---|---|
| Backend unavailable | The UI cannot reach it | `BACKEND_URL`, the network, the backend's log |
| Backend refused the connection | The secrets or the clocks differ | `UI_BACKEND_SECRET` on both, the time on both |
| Versions don’t match | The UI and backend releases do not fit together | The image tags of both |

The UI's own log names the cause. If it refuses to start, its last line says which
variable to remove or correct.

## Going back

Run the default deployment with the same variables, database and storage. Nothing
stored changes in either direction.
