#!/usr/bin/env bash
# validate.sh — runs every check that must pass before any change can ship.
#
# Exits non-zero on any failure. Each check prints PASS / FAIL.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[0;33m'
NC='\033[0m'

PASS=0
FAIL=0
FAILED_CHECKS=()

TEST_LOG=$(mktemp -t validate-tests.XXXXXX)
COVERAGE_LOG=$(mktemp -t validate-coverage.XXXXXX)
trap 'rm -f "$TEST_LOG" "$COVERAGE_LOG"' EXIT

pass() { echo -e "${GREEN}PASS${NC} — $1"; PASS=$((PASS + 1)); }
fail() {
  echo -e "${RED}FAIL${NC} — $1"
  FAIL=$((FAIL + 1))
  FAILED_CHECKS+=("$1")
}
skip() { echo -e "${YELLOW}SKIP${NC} — $1"; }
section() { echo; echo -e "${YELLOW}── $1 ──${NC}"; }

# ── 1. typecheck ──────────────────────────────────────────────────────────────
section "1. pnpm typecheck"
if pnpm -s typecheck; then pass "typecheck"; else fail "typecheck"; fi

# ── 2. lint ───────────────────────────────────────────────────────────────────
section "2. pnpm lint"
if pnpm -s lint; then pass "lint"; else fail "lint"; fi

# ── 3. tests ──────────────────────────────────────────────────────────────────
section "3. pnpm test"
if pnpm -s test 2>&1 | tee "$TEST_LOG"; then
  pass "tests"
else
  # pipefail propagates the pnpm exit code
  fail "tests"
fi

# ── 4. drizzle schema check ───────────────────────────────────────────────────
section "4. drizzle-kit check"
if [ -z "${DATABASE_URL:-}" ]; then
  skip "drizzle schema check — DATABASE_URL not set"
elif ! node -e "
  const url = process.env.DATABASE_URL;
  const m = url.match(/[@]([^:/]+):?([0-9]*)\//);
  const host = m?.[1] ?? 'localhost';
  const port = parseInt(m?.[2] || '5432');
  const net = require('net');
  const s = net.createConnection({ host, port });
  s.on('connect', () => { s.destroy(); process.exit(0); });
  s.on('error', () => process.exit(1));
" 2>/dev/null; then
  skip "drizzle schema check — database not reachable (run ./validate.sh once docker compose is up)"
else
  if pnpm --filter "@wayfinder/adapters" -s db:check; then
    pass "drizzle schema"
  else
    fail "drizzle schema"
  fi
fi

# ── 5. domain purity ──────────────────────────────────────────────────────────
section "5. packages/domain has no external imports"
DOMAIN_LEAKS=$(grep -rnE "from ['\"][^.]" packages/domain/src \
    --include="*.ts" --exclude="*.test.ts" 2>/dev/null \
  | grep -vE "from ['\"]\\." \
  | grep -vE "^[^:]+:[0-9]+:\s*//")
if [ -z "$DOMAIN_LEAKS" ]; then
  pass "domain purity"
else
  fail "domain purity — non-relative imports found:"
  echo "$DOMAIN_LEAKS"
fi

# ── 6. table naming convention ────────────────────────────────────────────────
section "6. all Drizzle tables match ^(core|ai|kb|admin|app|job)_[a-z_]+\$"
SCHEMA_DIR="packages/adapters/src/db/schema"
BAD_TABLES=$(grep -rhE "pgTable\(\"[^\"]+\"" "$SCHEMA_DIR" 2>/dev/null \
  | sed -E 's/.*pgTable\("([^"]+)".*/\1/' \
  | grep -vE "^(core|ai|kb|admin|app|job)_[a-z_]+$" || true)
if [ -z "$BAD_TABLES" ]; then
  pass "table names"
else
  fail "table names — these violate the prefix rule:"
  echo "$BAD_TABLES"
fi

# ── 7. version sync ───────────────────────────────────────────────────────────
section "7. VERSION matches root package.json version"
VERSION_FILE=$(tr -d '[:space:]' < VERSION)
PKG_VERSION=$(node -e "process.stdout.write(require('./package.json').version)")
if [ "$VERSION_FILE" = "$PKG_VERSION" ]; then
  pass "version sync ($VERSION_FILE)"
else
  fail "version mismatch — VERSION='$VERSION_FILE' package.json='$PKG_VERSION'"
fi

# ── 8. doc lifecycle ──────────────────────────────────────────────────────────
# For each file in to-be-implemented/, fail if any implementation summary
# in implemented/ references it as completed (means it should have been moved).
section "8. doc lifecycle — to-be-implemented/* not referenced as done in implemented/"
DOC_VIOLATIONS=""
if [ -d docs/development/to-be-implemented ] && [ -d docs/development/implemented ]; then
  while IFS= read -r doc; do
    base=$(basename "$doc")
    # Skip README and any "_*.md" meta files — only phase docs are tracked.
    case "$base" in
      README.md|_*) continue ;;
    esac
    if grep -rl --include="*.md" "$base" docs/development/implemented/ > /dev/null 2>&1; then
      DOC_VIOLATIONS+="$doc referenced in implemented/\n"
    fi
  done < <(find docs/development/to-be-implemented -type f -name "*.md" 2>/dev/null)
fi
if [ -z "$DOC_VIOLATIONS" ]; then
  pass "doc lifecycle"
else
  fail "doc lifecycle:"
  printf '%b' "$DOC_VIOLATIONS"
fi

# ── 9. health checker wiring ──────────────────────────────────────────────────
# Verify every required health-checker adapter class exists in the codebase
# so no derived app ships without them wired.
section "9. health checker adapters exist in codebase"
HEALTH_FILES=(
  "packages/adapters/src/health/db-health-checker.ts"
  "packages/adapters/src/health/ai-health-checker.ts"
  "packages/adapters/src/health/composite-health-checker.ts"
)
MISSING_HEALTH=""
for f in "${HEALTH_FILES[@]}"; do
  [ -f "$f" ] || MISSING_HEALTH+="  missing: $f\n"
done
if [ -z "$MISSING_HEALTH" ]; then
  pass "health checker adapters present"
else
  fail "health checker adapters missing:"
  printf '%b' "$MISSING_HEALTH"
fi

# Verify CompositeHealthChecker is wired into the API container
if grep -q "CompositeHealthChecker" apps/api/src/container.ts 2>/dev/null; then
  pass "CompositeHealthChecker wired in API container"
else
  fail "CompositeHealthChecker not found in apps/api/src/container.ts"
fi

# ── 10. external service connectivity (WARN only — never blocks CI) ───────────
section "10. external service connectivity (informational)"
warn() { echo -e "${YELLOW}WARN${NC} — $1"; }

# Postgres
if command -v pg_isready &>/dev/null && [ -n "${DATABASE_URL:-}" ]; then
  # Extract host and port from DATABASE_URL
  PG_HOST=$(echo "$DATABASE_URL" | sed -E 's|.*@([^:/]+).*|\1|')
  PG_PORT=$(echo "$DATABASE_URL" | sed -E 's|.*:([0-9]+)/.*|\1|')
  PG_PORT="${PG_PORT:-5432}"
  if pg_isready -h "$PG_HOST" -p "$PG_PORT" -q 2>/dev/null; then
    pass "postgres reachable ($PG_HOST:$PG_PORT)"
  else
    warn "postgres not reachable at $PG_HOST:$PG_PORT (expected in CI — ignore if no DB)"
  fi
else
  warn "postgres connectivity skipped (pg_isready not found or DATABASE_URL not set)"
fi

# AI provider key
AI_PROVIDER="${AI_DEFAULT_PROVIDER:-anthropic}"
case "$AI_PROVIDER" in
  anthropic)  KEY_VAR="ANTHROPIC_API_KEY" ;;
  openai)     KEY_VAR="OPENAI_API_KEY" ;;
  mistral)    KEY_VAR="MISTRAL_API_KEY" ;;
  *)          KEY_VAR="" ;;
esac
if [ -n "${KEY_VAR:-}" ] && [ -n "${!KEY_VAR:-}" ]; then
  pass "AI provider key set ($AI_PROVIDER)"
else
  warn "AI provider key not set for '$AI_PROVIDER' (set ${KEY_VAR:-ANTHROPIC_API_KEY} to suppress)"
fi

# ── 11. dependency security audit ────────────────────────────────────────────
# The gate itself lives in scripts/audit-check.sh so this and CI cannot drift on
# what counts as blocking. It handles the registry-outage skip and the advisory
# allowlist (each entry justified at the call site).
section "11. pnpm audit (high + critical vulnerabilities)"
AUDIT_OUTPUT=$(./scripts/audit-check.sh 2>&1)
AUDIT_STATUS=$?
echo "$AUDIT_OUTPUT"
if [ "$AUDIT_STATUS" -ne 0 ]; then
  fail "high or critical vulnerabilities found — run './scripts/audit-check.sh' for details"
elif echo "$AUDIT_OUTPUT" | grep -q "^SKIP —"; then
  skip "pnpm audit endpoint unavailable (npm retired the legacy audit API) — dependency audit not run"
else
  pass "no blocking high/critical vulnerabilities"
fi

# ── 11b. OSV-Scanner on the lockfile ──────────────────────────────────────────
# Same rule and allowlist as section 11, independent advisory database. CI is
# cleared because CI's blocking OSV run is the security job, which installs the
# scanner; the validate job does not, and must skip rather than fail.
section "11b. OSV-Scanner (high + critical vulnerabilities)"
OSV_OUTPUT=$(CI= ./scripts/osv-check.sh 2>&1)
OSV_STATUS=$?
echo "$OSV_OUTPUT"
if [ "$OSV_STATUS" -ne 0 ]; then
  fail "high or critical vulnerabilities found — run './scripts/osv-check.sh' for details"
elif echo "$OSV_OUTPUT" | grep -q "^SKIP —"; then
  skip "OSV-Scanner not installed or advisory database unreachable — OSV scan not run"
else
  pass "no blocking high/critical vulnerabilities"
fi

# ── 11c. security waivers still have a reason to exist ────────────────────────
# A waiver (audit-allowlist.sh, .trivyignore) must end the moment a fix is
# reachable. The rules are unit-tested here; the live re-check against OSV skips
# when OSV is unreachable — CI's security job and the weekly waiver-review run it
# strictly.
section "11c. security waivers are still needed"
if ! node --test scripts/waiver-rules.test.mjs > /dev/null 2>&1; then
  fail "waiver rules failing their tests — run 'node --test scripts/waiver-rules.test.mjs'"
else
  WAIVER_OUTPUT=$(node scripts/waiver-check.mjs 2>&1)
  WAIVER_STATUS=$?
  echo "$WAIVER_OUTPUT"
  if [ "$WAIVER_STATUS" -ne 0 ]; then
    fail "a security waiver must be removed or its fix taken — run 'node scripts/waiver-check.mjs'"
  elif echo "$WAIVER_OUTPUT" | grep -q "^SKIP —"; then
    skip "OSV unreachable — waivers not re-checked (their rules passed)"
  else
    pass "every waiver is still needed"
  fi
fi

# ── 11d. Semgrep static security scan ────────────────────────────────────────
# CI is cleared for the same reason as 11b: the blocking run is the security job,
# which installs Semgrep; here a missing scanner or registry is a skip.
section "11d. Semgrep (static security scan)"
SEMGREP_OUTPUT=$(CI= ./scripts/semgrep-check.sh 2>&1)
SEMGREP_STATUS=$?
echo "$SEMGREP_OUTPUT"
if [ "$SEMGREP_STATUS" -ne 0 ]; then
  fail "Semgrep findings — run './scripts/semgrep-check.sh' for details"
elif echo "$SEMGREP_OUTPUT" | grep -q "^SKIP —"; then
  skip "Semgrep not installed or rule registry unreachable — static scan not run"
else
  pass "no Semgrep findings"
fi

# ── 11e. advisory floors held by overrides ───────────────────────────────────
# Advisories fixed by an override rather than a direct bump: a lockfile
# regeneration that drops the override fails here, whatever its severity.
section "11e. lockfile advisory floors"
if node --test scripts/lockfile-advisories.test.mjs > /dev/null 2>&1; then
  pass "no lockfile resolves below a pinned advisory floor"
else
  fail "a lockfile resolves a vulnerable version — run 'node --test scripts/lockfile-advisories.test.mjs'"
fi

# ── 11f. e2e Playwright supports the CI runner OS ────────────────────────────
# ubuntu-latest is Ubuntu 26.04; Playwright below 1.62 cannot install browsers
# there, so every e2e job would fail before running a spec.
section "11f. e2e Playwright supports the CI runner OS"
if node --test scripts/e2e-playwright-platform.test.mjs > /dev/null 2>&1; then
  pass "e2e lockfile resolves a Playwright with Ubuntu 26.04 support"
else
  fail "e2e Playwright too old for the CI runner — run 'node --test scripts/e2e-playwright-platform.test.mjs'"
fi

# ── 11g. supported Node runtime ──────────────────────────────────────────────
# The image, the workflows and the API bundle each pin Node, and Dependabot
# ignores its majors, so an end-of-life or half-moved version fails here.
section "11g. supported Node runtime"
if node --test scripts/node-runtime.test.mjs > /dev/null 2>&1; then
  pass "every Node pin is supported and matches what it deploys on"
else
  fail "a Node pin is end-of-life or out of step — run 'node --test scripts/node-runtime.test.mjs'"
fi

# ── 12. test files exist in domain and application ────────────────────────────
section "12. domain and application packages have tests"
DOMAIN_TESTS=$(find packages/domain/src -name "*.test.ts" 2>/dev/null | wc -l | tr -d ' ')
APP_TESTS=$(find packages/application/src -name "*.test.ts" 2>/dev/null | wc -l | tr -d ' ')
if [ "$DOMAIN_TESTS" -ge 1 ]; then
  pass "packages/domain has $DOMAIN_TESTS test file(s)"
else
  fail "packages/domain has no test files — write tests before shipping"
fi
if [ "$APP_TESTS" -ge 1 ]; then
  pass "packages/application has $APP_TESTS test file(s)"
else
  fail "packages/application has no test files — write tests before shipping"
fi

# ── 13. test coverage meets thresholds (domain + application) ─────────────────
section "13. test coverage thresholds (domain + application)"
DOMAIN_PKG=$(node -e "process.stdout.write(require('./packages/domain/package.json').name)")
APP_PKG=$(node -e "process.stdout.write(require('./packages/application/package.json').name)")
if { pnpm --filter "$DOMAIN_PKG" -s test:coverage && \
     pnpm --filter "$APP_PKG" -s test:coverage; } 2>&1 | tee "$COVERAGE_LOG"; then
  pass "coverage meets thresholds"
else
  fail "coverage below thresholds — see output above (targets: 70% lines, 70% functions)"
fi

# ── 15. web accessibility (WCAG 2.2 AA — jsx-a11y) ───────────────────────────
# Runs the jsx-a11y "strict" ruleset over apps/web in isolation so a11y
# regressions fail CI even if the general lint config is weakened. Covers the
# machine-checkable WCAG 2.2 AA criteria (alt text, labels, ARIA, keyboard
# handlers, no positive tabindex). Runtime-only criteria (contrast, focus
# order, target size) are documented in docs/accessibility.md.
section "15. web accessibility (jsx-a11y strict)"
A11Y_CONFIG="apps/web/eslint.config.a11y.js"
if [ ! -f "$A11Y_CONFIG" ]; then
  fail "accessibility config missing — expected $A11Y_CONFIG"
elif pnpm --filter "@wayfinder/web" -s lint:a11y; then
  pass "web accessibility (jsx-a11y strict)"
else
  fail "web accessibility — jsx-a11y violations found (see output above)"
fi

# ── 16. source file size guard ────────────────────────────────────────────────
# Large files concentrate change risk and merge conflicts. Warn at 700 lines,
# fail at 800. Test files are excluded (covered by review, not by this ratchet).
# The allowlist holds legacy offenders scheduled for decomposition in
# docs/development/to-be-implemented/code-quality-hot-paths-and-decomposition.phase.md
# — they warn instead of failing. NEVER add new entries; only remove them.
section "16. source file size (warn ≥ 700, fail ≥ 800 lines)"
SIZE_WARN_LINES=700
SIZE_FAIL_LINES=800
# Empty: the Code-Quality Hot-Paths phase decomposed every legacy offender below
# the 800-line fail line, so the ratchet now enforces the limit with no
# grandfathered exceptions. Do not add entries — split the file instead.
SIZE_LEGACY_ALLOWLIST=()
SIZE_FAILURES=""
SIZE_WARNINGS=""
while IFS= read -r source_file; do
  line_count=$(wc -l < "$source_file")
  [ "$line_count" -lt "$SIZE_WARN_LINES" ] && continue
  is_legacy=false
  for legacy_file in ${SIZE_LEGACY_ALLOWLIST[@]+"${SIZE_LEGACY_ALLOWLIST[@]}"}; do
    if [ "$source_file" = "$legacy_file" ]; then is_legacy=true; break; fi
  done
  if [ "$line_count" -ge "$SIZE_FAIL_LINES" ] && [ "$is_legacy" = false ]; then
    SIZE_FAILURES+="  $line_count  $source_file\n"
  else
    SIZE_WARNINGS+="  $line_count  $source_file\n"
  fi
done < <(find packages/*/src apps/*/src -type f \( -name "*.ts" -o -name "*.tsx" \) \
  ! -name "*.test.ts" ! -name "*.test.tsx" ! -name "*.spec.ts" 2>/dev/null)
if [ -n "$SIZE_WARNINGS" ]; then
  warn "files at or above $SIZE_WARN_LINES lines — split when next touched:"
  printf '%b' "$SIZE_WARNINGS"
fi
if [ -z "$SIZE_FAILURES" ]; then
  pass "no non-legacy source file at or above $SIZE_FAIL_LINES lines"
else
  fail "source files at or above $SIZE_FAIL_LINES lines — decompose before shipping:"
  printf '%b' "$SIZE_FAILURES"
fi

# ── 17. application layer purity ─────────────────────────────────────────────
# Allowlist counterpart to the ESLint denylist: packages/application may import
# only @wayfinder/domain and @wayfinder/shared. A denylist misses newly added
# dependencies; this catches any non-relative import outside the two packages.
section "17. packages/application imports only @wayfinder/domain and @wayfinder/shared"
APPLICATION_LEAKS=$(grep -rnE "from ['\"][^.]" packages/application/src \
    --include="*.ts" --exclude="*.test.ts" 2>/dev/null \
  | grep -vE "from ['\"]@wayfinder/(domain|shared)['\"/]" \
  | grep -vE "^[^:]+:[0-9]+:\s*//")
if [ -z "$APPLICATION_LEAKS" ]; then
  pass "application purity"
else
  fail "application purity — imports outside @wayfinder/domain and @wayfinder/shared:"
  echo "$APPLICATION_LEAKS"
fi

# ── 18. apps do not import the ORM directly ──────────────────────────────────
# Apps wire adapters; they must not talk to Drizzle or the driver themselves.
# e2e-fixtures.ts is exempt: test seeding writes rows the product deliberately
# exposes no API for.
section "18. apps/* do not import drizzle-orm or postgres directly"
APP_ORM_LEAKS=$(grep -rnE "from ['\"](drizzle-orm|postgres)['\"/]" apps/web/src apps/api/src \
    --include="*.ts" --include="*.tsx" 2>/dev/null \
  | grep -v "e2e-fixtures.ts" \
  | grep -vE "^[^:]+:[0-9]+:\s*//")
if [ -z "$APP_ORM_LEAKS" ]; then
  pass "apps do not import the ORM"
else
  fail "apps import the ORM directly — go through @wayfinder/adapters:"
  echo "$APP_ORM_LEAKS"
fi

# ── 18b. test file size guard ────────────────────────────────────────────────
# Section 16 exempts test files, which is how approvals.test.ts reached 3,783
# lines covering eight use cases — nobody could tell which spec owned what, and
# the shared doubles at the top made every one of them load the others' setup.
#
# Tests get their own, looser line than source: a table-driven spec legitimately
# runs long, and splitting one purely to hit a number buries the subject. The
# fail line is set to catch the monolith-of-many-subjects case, not length as
# such. Split by subject — one file per use case — rather than by line count.
section "18b. test file size (warn >= 800, fail >= 1600 lines)"
TEST_SIZE_WARN_LINES=800
TEST_SIZE_FAIL_LINES=1600
TEST_SIZE_FAILURES=""
TEST_SIZE_WARNINGS=""
while IFS= read -r test_file; do
  line_count=$(wc -l < "$test_file")
  [ "$line_count" -lt "$TEST_SIZE_WARN_LINES" ] && continue
  if [ "$line_count" -ge "$TEST_SIZE_FAIL_LINES" ]; then
    TEST_SIZE_FAILURES+="  $line_count  $test_file\n"
  else
    TEST_SIZE_WARNINGS+="  $line_count  $test_file\n"
  fi
done < <(find packages/*/src apps/*/src -type f \
  \( -name "*.test.ts" -o -name "*.test.tsx" -o -name "*.spec.ts" \) 2>/dev/null)
if [ -n "$TEST_SIZE_WARNINGS" ]; then
  warn "test files at or above $TEST_SIZE_WARN_LINES lines — split by subject when next touched:"
  printf '%b' "$TEST_SIZE_WARNINGS"
fi
if [ -z "$TEST_SIZE_FAILURES" ]; then
  pass "no test file at or above $TEST_SIZE_FAIL_LINES lines"
else
  fail "test files at or above $TEST_SIZE_FAIL_LINES lines — split by subject before shipping:"
  printf '%b' "$TEST_SIZE_FAILURES"
fi

# ── 19. no focused tests ─────────────────────────────────────────────────────
# A committed .only silently skips the rest of the suite in CI.
section "19. no describe.only / it.only / test.only committed"
FOCUSED_TESTS=$(grep -rnE "\b(describe|it|test)\.only\(" \
    packages/*/src apps/*/src tests \
    --include="*.test.ts" --include="*.test.tsx" --include="*.spec.ts" 2>/dev/null)
if [ -z "$FOCUSED_TESTS" ]; then
  pass "no focused tests"
else
  fail "focused tests found — remove .only:"
  echo "$FOCUSED_TESTS"
fi

# ── 20. shell arrays are safe to expand on bash 3.2 ──────────────────────────
# macOS ships bash 3.2, where expanding an empty array as "${arr[@]}" while
# `set -u` is active aborts the script — bash 4.4+ expands it to nothing
# instead. Every script here runs under `set -u`, so an array that can be empty
# at its expansion point must use ${arr[@]+"${arr[@]}"}. CI runs bash 5 and
# would never catch this, which is why it is a static check rather than a test.
section "20. arrays declared empty use the bash 3.2 safe expansion"
UNSAFE_ARRAYS=""
while IFS= read -r script_file; do
  [ -n "$script_file" ] || continue
  while IFS= read -r array_name; do
    [ -n "$array_name" ] || continue
    # Both subscripts abort identically on bash 3.2 — "${arr[@]}" and
    # "${arr[*]}" alike — so both are checked. The safe forms
    # ${NAME[@]+"${NAME[@]}"} and ${NAME[@]+${NAME[*]}} contain the unsafe form
    # as a substring, so a line only counts as unguarded when the "[@]+" token
    # is absent from it.
    unguarded=$(grep -nE "\"\\\$\{${array_name}\[[@*]\]\}\"" "$script_file" 2>/dev/null \
      | grep -v "\${${array_name}\[@\]+" || true)
    [ -n "$unguarded" ] || continue
    while IFS= read -r hit; do
      UNSAFE_ARRAYS="$UNSAFE_ARRAYS  $script_file:$hit\n"
    done <<< "$unguarded"
  done < <(grep -oE '^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*=\(\)[[:space:]]*$' "$script_file" 2>/dev/null \
    | sed -E 's/^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=\(\).*/\1/')
done < <(find . -name "*.sh" -not -path "*/node_modules/*" 2>/dev/null)
if [ -z "$UNSAFE_ARRAYS" ]; then
  pass "no empty-array expansions that would abort on bash 3.2"
else
  fail "arrays declared empty but expanded unguarded — use \${NAME[@]+\"\${NAME[@]}\"}:"
  printf '%b' "$UNSAFE_ARRAYS"
fi

# ── 21. restart.sh --with-mocks does not enable Entra or Graph ───────────────
# A complete set of ENTRA_* credentials switches Entra on by itself, with no DB
# row and no admin action (ADR-025 §1, buildEnvAuthConfig), and a complete set of
# M365_* credentials is what buildPeopleDirectory reads as "Graph is configured".
# So exporting either from the mocks path would silently enable a feature on
# every mocked install and make local behaviour differ from a real deployment.
# The mock supplies the host overrides only — ENTRA_AUTHORITY, M365_GRAPH_BASE_URL
# and M365_AUTHORITY — and prints the credentials for the admin to paste in.
section "21. restart.sh --with-mocks does not pre-fill Entra or Graph credentials"
CREDENTIAL_EXPORTS=$(grep -nE '^[[:space:]]*export[[:space:]]+(ENTRA|M365)_(TENANT_ID|CLIENT_ID|CLIENT_SECRET)=' restart.sh || true)
if [ -z "$CREDENTIAL_EXPORTS" ]; then
  pass "restart.sh exports no Entra or M365 credentials — a mocked install starts with both off"
else
  fail "restart.sh exports credentials, which auto-enables Entra or Graph on a mocked install:"
  echo "$CREDENTIAL_EXPORTS" | sed 's/^/  /'
fi

# ── 22. the schema has a migration behind every change ───────────────────────
# Compares the schema against its own snapshot, so unlike section 4 it needs no
# database and runs in CI. Catches a schema edit that was never generated into a
# migration — the state that used to be papered over by `drizzle-kit push`.
section "22. schema matches its generated migrations"
if pnpm --filter "@wayfinder/adapters" -s db:drift; then
  pass "schema matches its migrations"
else
  fail "schema has changes with no migration — run pnpm db:generate and commit the SQL"
fi

# ── 23. nothing pushes the schema straight at the database ───────────────────
# `drizzle-kit push` diffs the live database instead of the migration history.
# On this schema that diff never converges, so it re-runs the same statements on
# every start and asks to truncate tables that hold rows. Migrations only.
section "23. no drizzle-kit push in scripts or package manifests"
PUSH_CALLS=$(grep -rnE "drizzle-kit push|db:push" \
    restart.sh scripts package.json packages/*/package.json apps/*/package.json \
    2>/dev/null \
  | grep -vE "^[^:]+:[0-9]+:[[:space:]]*#" || true)
if [ -z "$PUSH_CALLS" ]; then
  pass "no drizzle-kit push — the schema only changes through migrations"
else
  fail "drizzle-kit push found — it can truncate tables and records nothing in the migration history:"
  echo "$PUSH_CALLS" | sed 's/^/  /'
fi

# ── 24. retired: the session runner guard ────────────────────────────────────
# This was a regression fence for ADR-048: while flow test runs were being built,
# nothing in the runner was allowed to change, because a test run had to reuse it
# untouched. That phase shipped, and the fence has now been overtaken by ADR-057
# and ADR-058, which require the runner to change: an accepted flow-memory lesson
# renders as a <learned_guidance> block in buildSystemPrompt and is resolved live
# on the turn path. Keeping the guard would fail every future prompt change, so
# it is retired rather than base-ref-bumped — bumping only defers the same
# failure to the next release. ADR-048's actual invariant (a test run reuses the
# live runner rather than forking it) is asserted where it belongs, in the
# flow-test use-case tests.

# ── Summary ───────────────────────────────────────────────────────────────────
echo
# ── 25. every deployment guide documents every required env var ──────────────
# Adding a required variable to a zod schema is a one-line change that silently
# invalidates five deployment guides at once, and nobody finds out until an
# operator hits a startup crash the docs never mentioned. Delegated to a script
# so the parsing lives somewhere it can be read and fixed.
section "25. deployment guides document required variables and the migrate command"
if GUIDE_ENV_OUTPUT=$(node scripts/check-guide-env-coverage.mjs 2>&1); then
  pass "$GUIDE_ENV_OUTPUT"
else
  fail "deployment guides are out of step with what the app needs:"
  echo "$GUIDE_ENV_OUTPUT" | sed 's/^/  /'
fi


# ── 26. no template residue ──────────────────────────────────────────────────
# Wayfinder was cloned from ai-app-template and kept its framework packages
# in-tree, so the template's detach path never ran to completion. What it left
# behind was actively dangerous: `pnpm run init` would `rm -rf packages/` and
# reset git history, guarded only by the presence of a single dotfile. The
# scripts and their marker files are gone; this stops them coming back with the
# next clone-and-rename, and holds the package scope at @wayfinder.
#
# docs/development/implemented/ is exempt: those files record what was true at
# the time of each past release, and the old scope is part of that record.
section "26. no ai-app-template residue (scripts, marker files, old package scope)"
TEMPLATE_RESIDUE=""

for stale in scripts/init-project.sh scripts/update-framework.sh \
             .framework-scope .template-version \
             docs/guides/updating-the-framework.md; do
  if [ -e "$stale" ]; then
    TEMPLATE_RESIDUE+="  template file is back: $stale"$'\n'
  fi
done

if ! node --test scripts/find-template-scope-leaks.test.mjs > /dev/null 2>&1; then
  TEMPLATE_RESIDUE+="  scope scan failing its tests — run 'node --test scripts/find-template-scope-leaks.test.mjs'"$'\n'
fi
if ! SCOPE_LEAKS=$(scripts/find-template-scope-leaks.sh); then
  TEMPLATE_RESIDUE+="  scripts/find-template-scope-leaks.sh failed — run it directly to see why"$'\n'
fi
if [ -n "$SCOPE_LEAKS" ]; then
  TEMPLATE_RESIDUE+="  old template package scope outside docs/development/implemented/:"$'\n'
  TEMPLATE_RESIDUE+=$(echo "$SCOPE_LEAKS" | sed 's/^/    /')$'\n'
fi

if [ -z "$TEMPLATE_RESIDUE" ]; then
  pass "no template residue"
else
  fail "ai-app-template residue found:"
  printf '%b' "$TEMPLATE_RESIDUE"
fi

# ── 27. the primary colour is only ever a token ──────────────────────────────
# An install's brand colour replaces the primary ramp by overriding its CSS
# variables (ADR-061 §2). A hard-coded Wayfinder blue is a spot the brand never
# reaches, so outside the token definitions, their TypeScript mirror, the named
# data colours and test files (which render nothing), the ramp must be
# referenced as a token.
section "27. no primary-ramp colour literals in apps/web/src"
RAMP_LITERALS=$(grep -rniE "#(2f56d3|1f3ea8|eaeefb|c3cef2)|rgba\(47, *86, *211" apps/web/src \
    --include="*.ts" --include="*.tsx" --include="*.css" \
    --exclude="*.test.ts" --exclude="*.test.tsx" 2>/dev/null \
  | grep -vE "^apps/web/src/lib/(design-tokens|data-colours)\.ts:" \
  | grep -vE "^apps/web/src/styles/globals\.css:[0-9]+:[[:space:]]*--(wf-primary|primary-hover|primary-light|primary-dim):" \
  || true)
if [ -z "$RAMP_LITERALS" ]; then
  pass "primary colour referenced only through tokens"
else
  fail "primary-ramp literals found — use the wf-primary* tokens so the brand colour reaches them:"
  echo "$RAMP_LITERALS" | sed 's/^/  /'
fi

# ── 28. dependabot targets the current release branch ────────────────────────
# Dependency bumps are fixes, so they belong on the release line. Cutting a new
# line moves the CLAUDE.md pointer; this catches a dependabot.yml left behind.
section "28. dependabot target-branch matches the current release branch"
CURRENT_RELEASE_BRANCH=$(sed -nE 's/^\*\*Current release branch: `([^`]+)`.*/\1/p' CLAUDE.md)
STALE_TARGETS=$(grep -nE '^[[:space:]]*target-branch:' .github/dependabot.yml \
  | grep -vE "target-branch:[[:space:]]*\"?${CURRENT_RELEASE_BRANCH}\"?[[:space:]]*$" || true)
TARGET_COUNT=$(grep -cE '^[[:space:]]*target-branch:' .github/dependabot.yml || true)
if [ -z "$CURRENT_RELEASE_BRANCH" ]; then
  fail "could not read the 'Current release branch:' pointer from CLAUDE.md"
elif [ "$TARGET_COUNT" = "0" ]; then
  fail ".github/dependabot.yml sets no target-branch — version updates would open against main"
elif [ -n "$STALE_TARGETS" ]; then
  fail "every target-branch in .github/dependabot.yml must be $CURRENT_RELEASE_BRANCH:"
  echo "$STALE_TARGETS" | sed 's/^/  /'
else
  pass "dependabot targets $CURRENT_RELEASE_BRANCH"
fi

# ── 29. a database from the previous release line upgrades cleanly ───────────
# Drizzle skips any migration older than the newest one a database recorded, so
# a release line that numbered its migrations independently could upgrade by
# silently skipping most of this line's schema. This migrates a throwaway
# database exactly as release/alpha-2 left it, upgrades it, and requires the
# same schema a fresh database gets (release-line-reconciliation.ts).
section "29. an alpha-2 database upgrades to this schema"
if [ -z "${DATABASE_URL:-}" ]; then
  skip "upgrade rehearsal — DATABASE_URL not set"
elif ! node -e "
  const m = process.env.DATABASE_URL.match(/[@]([^:/]+):?([0-9]*)\//);
  const s = require('net').createConnection({ host: m?.[1] ?? 'localhost', port: parseInt(m?.[2] || '5432') });
  s.on('connect', () => { s.destroy(); process.exit(0); });
  s.on('error', () => process.exit(1));
" 2>/dev/null; then
  skip "upgrade rehearsal — database not reachable"
elif pnpm --filter "@wayfinder/adapters" -s db:rehearse-upgrade; then
  pass "an alpha-2 database upgrades to the same schema as a fresh one"
else
  fail "an alpha-2 database does not upgrade cleanly — see release-line-upgrade.rehearsal.test.ts"
fi

# ── 30. API contract number ──────────────────────────────────────────────────
# The UI and backend refuse to work together unless their contract numbers are
# equal, so a changed interface with an unchanged number would let two halves
# that disagree talk to each other (ADR-072 §3).
section "30. API contract number matches the interface"
if CONTRACT_OUTPUT=$(pnpm -s contract:check 2>&1); then
  pass "contract number is current"
else
  fail "contract number is out of date:"
  echo "$CONTRACT_OUTPUT" | sed 's/^/  /'
fi

echo "──────────────────────────────────────────"
echo "Passed: $PASS"
echo "Failed: $FAIL"
if [ $FAIL -eq 0 ]; then
  echo -e "${GREEN}All validations passed.${NC}"
  exit 0
fi

echo
echo -e "${RED}Failed checks:${NC}"
for check in ${FAILED_CHECKS[@]+"${FAILED_CHECKS[@]}"}; do
  echo "  - $check"
done

# If the test or coverage step failed, surface the individual failing tests
# from the captured logs. Vitest marks failures with "FAIL <path>" lines
# and "× <test name>" / " ✗ <test name>" lines; we union both styles.
extract_failing_tests() {
  local log="$1"
  [ -s "$log" ] || return 0
  grep -E '(^|[[:space:]])(FAIL[[:space:]]|×[[:space:]]|✗[[:space:]])' "$log" \
    | sed -E 's/\x1B\[[0-9;]*[mK]//g' \
    | sort -u
}

TESTS_FAILED=false
COVERAGE_FAILED=false
for check in ${FAILED_CHECKS[@]+"${FAILED_CHECKS[@]}"}; do
  case "$check" in
    tests) TESTS_FAILED=true ;;
    "coverage below thresholds"*) COVERAGE_FAILED=true ;;
  esac
done

if [ "$TESTS_FAILED" = true ]; then
  echo
  echo -e "${RED}Failing tests (from pnpm test):${NC}"
  failing=$(extract_failing_tests "$TEST_LOG")
  if [ -n "$failing" ]; then
    echo "$failing" | sed 's/^/  /'
  else
    echo "  (no per-test failure lines detected — see full output above)"
  fi
fi

if [ "$COVERAGE_FAILED" = true ]; then
  echo
  echo -e "${RED}Failing tests (from coverage run):${NC}"
  failing=$(extract_failing_tests "$COVERAGE_LOG")
  if [ -n "$failing" ]; then
    echo "$failing" | sed 's/^/  /'
  else
    echo "  (no per-test failure lines detected — coverage threshold likely the cause; see output above)"
  fi
fi

echo
echo -e "${RED}Validation failed.${NC}"
exit 1
