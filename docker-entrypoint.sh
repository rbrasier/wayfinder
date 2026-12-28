#!/usr/bin/env bash
# One image, three jobs. The platform picks which by passing a command:
#
#   docker run … wayfinder            # web (the default)
#   docker run … wayfinder api        # scheduler + extraction workers; with
#                                     # UI_BACKEND_SECRET, the whole backend
#   docker run … wayfinder migrate    # apply migrations, then exit
#
# The -ui image can do only the first. Anything else is executed verbatim, so
# `docker run … wayfinder bash` still gets you a shell.
#
# Each job replaces this shell with node itself. A package manager in between does
# not reliably pass on the platform's stop signal, and running turns would be cut off.
set -euo pipefail

require_backend() {
  [ -d /app/apps/api ] && return
  echo "This is the UI-only image. Run '$1' from the full image, without the -ui suffix." >&2
  exit 1
}

case "${1:-web}" in
  web)
    cd /app/apps/web
    exec /app/scripts/with-root-env.sh node src/launcher/main.mjs start
    ;;
  api)
    require_backend api
    cd /app/apps/api
    exec node dist/index.js
    ;;
  migrate)
    require_backend migrate
    exec node /app/apps/api/dist/cli/migrate.js
    ;;
  *)
    exec "$@"
    ;;
esac
