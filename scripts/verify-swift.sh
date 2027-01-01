#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_BIN="$(mktemp -t coredatadeslop_verify)"
trap 'rm -f "$TMP_BIN"' EXIT

SWIFT_VER="$(swiftc --version | head -n 1)"
echo "Running Swift verification with: $SWIFT_VER"

run_check() {
  local label="$1"
  shift
  echo "→ Compiling ($label)..."
  swiftc -parse-as-library -swift-version 6 "$@" "$ROOT/scripts/verify-swift.swift" -o "$TMP_BIN"

  local sql_out
  sql_out="$("$TMP_BIN" -com.apple.CoreData.SQLDebug 4 -com.apple.CoreData.ConcurrencyDebug 1 2>&1)" || {
    echo "$sql_out" | tail -n 40 >&2
    exit 1
  }
  echo "$sql_out" | tail -n 3

  if ! grep -q 'ZSEARCHNAME >= ? AND  t0.ZSEARCHNAME < ?' <<<"$sql_out"; then
    echo "FAIL ($label): BEGINSWITH[n] did not produce an index-usable SQLite range predicate!" >&2
    echo "$sql_out" | grep -i "SELECT.*ZARTICLE" >&2 || true
    exit 1
  fi
  if ! grep -q 'SEARCH .*USING INDEX Z_Article_by_searchName' <<<"$sql_out"; then
    echo "FAIL ($label): BEGINSWITH[n] did not use the searchName fetch index!" >&2
    echo "$sql_out" | grep -E "SEARCH |SCAN " >&2 || true
    exit 1
  fi
  echo "OK ($label): BEGINSWITH[n] emits index-usable SQLite range scan (>= ? AND < ?) and uses the fetch index"
}

# 1. Standard Swift 6 strict concurrency
run_check "Swift 6"

# 2. Swift 6.2+ Approachable Concurrency (-default-isolation MainActor + NonisolatedNonsendingByDefault)
if echo 'let _ = 1' | swiftc -swift-version 6 -default-isolation MainActor -enable-upcoming-feature NonisolatedNonsendingByDefault -typecheck - 2>/dev/null; then
  run_check "Swift 6.2 Approachable Concurrency" -default-isolation MainActor -enable-upcoming-feature NonisolatedNonsendingByDefault
else
  echo "Skipping Swift 6.2 Approachable Concurrency flags (not supported by this swiftc)"
fi
