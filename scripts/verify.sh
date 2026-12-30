#!/usr/bin/env bash
# The gate: every build, test, lint and audit, each part in parallel. Exit 0 = safe to ship.
# Needs a Postgres it can write test rows to: TEST_DATABASE_URL (default: local velo_test).
set -u
cd "$(dirname "$0")/.."
export TEST_DATABASE_URL="${TEST_DATABASE_URL:-postgres://localhost:5432/velo_test}"
logs=$(mktemp -d)
run() { local n=$1; shift; ( "$@" ) >"$logs/$n" 2>&1; echo $? >"$logs/$n.exit"; }
backend() { cd backend && npx tsc -p tsconfig.json && DATABASE_URL="$TEST_DATABASE_URL" node dist/migrate.js && CI=1 npx jest --ci; }
frontend() { cd frontend && npm test && npm run build; }
sdk() { cd sdk && npm test; }
reconciler() { cd reconciler && cargo fmt --check && cargo clippy --all-targets -- -D warnings && CI=1 cargo test; }
contract() { cd contract && cargo fmt --check && cargo clippy --all-targets --locked -- -D warnings && cargo test --locked; }
audit() { for d in backend frontend sdk; do (cd $d && npm audit --audit-level=moderate) || exit 1; done; }

run backend backend   # first: it applies the migrations the reconciler tests need
run frontend frontend & run sdk sdk & run reconciler reconciler & run contract contract & run audit audit &
wait
fail=0
for n in backend frontend sdk reconciler contract audit; do
  if [ "$(cat "$logs/$n.exit")" = 0 ]; then echo "PASS $n"; else fail=1; echo "FAIL $n"; tail -40 "$logs/$n"; fi
done
exit $fail
