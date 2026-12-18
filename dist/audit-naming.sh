#!/usr/bin/env bash
# Regression guard: forbidden legacy branding and repo URLs.
#
# Searches tracked files with `git grep` (always present where the repo is). It
# used `rg` with errors hidden, so where rg wasn't installed it passed with hits
# in the tree. A failed search now fails the audit instead of looking like "no hits".
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT}"

# Files that name the forbidden patterns on purpose.
EXCLUDE=(
  ':(exclude)dist/audit-naming.sh'
  ':(exclude)dist/verify-nxt-plugin-contract.mjs'
  ':(exclude)dist/verify-post-processor-naming.sh'
)

FAIL=0

check_grep() {
  local label="$1"
  local pattern="$2"
  local hits
  local rc=0
  # -I skips binary files; -P for \b and \s. Exit 1 means no match, above 1 an error.
  hits="$(git grep -n -I -P -e "${pattern}" -- . "${EXCLUDE[@]}")" || rc=$?
  if [[ "${rc}" -gt 1 ]]; then
    echo "::error::audit-naming: git grep failed (exit ${rc}) for: ${label}" >&2
    exit 2
  fi
  if [[ -n "${hits}" ]]; then
    echo "::error::${label}" >&2
    echo "${hits}" >&2
    FAIL=1
  fi
}

check_grep "Forbidden spelling (use nxt)" '\bNeXT\b'
check_grep "Old repo URL" 'github\.com/benagricola/NeXT|github\.com/MillenniumMachines/NeXT([^-]|$)'
check_grep "Wrong DWC plugin paths" \
  'src/plugins/NeXT|/NeXT/|NeXT\.vue|"id":\s*"NeXT"|dwcWebpackChunk":\s*"NeXT"'
check_grep "Retired tagline" 'Next-Gen Extended Tooling'
check_grep "Retired i18n namespace" 'plugins\.next'
check_grep "Legacy post-processor names" 'next_post\.py|next\.cps|-post-freecad\.py'

if [[ "${FAIL}" -ne 0 ]]; then
  echo "audit-naming: FAILED" >&2
  exit 1
fi

echo "audit-naming: OK"
