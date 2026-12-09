#!/usr/bin/env bash
# Runs every end-to-end check against a local production build.
# Usage: tests/e2e/run_all.sh [base_url]   (default http://localhost:4173)
set -u
cd "$(dirname "$0")"
BASE_URL="${1:-${BASE_URL:-http://localhost:4173}}"
status=0
for t in test_funnel.py test_dashboard.py test_kits.py; do
  echo "=== $t"
  python3 "$t" "$BASE_URL" || status=1
done
exit $status
