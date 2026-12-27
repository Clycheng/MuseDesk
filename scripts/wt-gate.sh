#!/usr/bin/env bash
set -euo pipefail

# MuseDesk Worktree Gate (wt-gate.sh)
# Enforces:
#   1. Isolated temporary MUSEDESK_HOME (hard-refuses $HOME/.musedesk) with trap cleanup
#   2. Cross-process fcntl.flock memory guard (safe across SIGKILL / kill -9)
#   3. Strict non-drifting VITE_PORT (strictPort: true)
#   4. Full `make check` + optional musedesk-cloud overlay zero-leak build check

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
LOCK_FILE="${WT_GATE_LOCK_FILE:-/tmp/musedesk-wt-gate.lock}"
CLOUD_REPO="${CLOUD_REPO_DIR:-$(cd "${REPO_ROOT}/.." && pwd)/musedesk-cloud}"

canon_path() {
  python3 -c 'import os,sys; print(os.path.realpath(os.path.expanduser(sys.argv[1])))' "$1"
}

PROD_HOME="$(canon_path "${HOME}/.musedesk")"
AUTO_TMP_HOME=""

cleanup() {
  if [ -n "${AUTO_TMP_HOME}" ] && [ -d "${AUTO_TMP_HOME}" ]; then
    rm -rf "${AUTO_TMP_HOME}"
  fi
}
trap cleanup EXIT INT TERM

if [ -n "${MUSEDESK_HOME:-}" ]; then
  CANON_TARGET="$(canon_path "${MUSEDESK_HOME}")"
  if [ "${CANON_TARGET}" = "${PROD_HOME}" ] || [[ "${CANON_TARGET}" == "${PROD_HOME}/"* ]]; then
    echo "[wt-gate] REFUSED: MUSEDESK_HOME (${CANON_TARGET}) points to production ~/.musedesk. Use an isolated temp directory." >&2
    exit 2
  fi
  mkdir -p "${MUSEDESK_HOME}"
else
  AUTO_TMP_HOME="$(mktemp -d "${TMPDIR:-/tmp}/musedesk-wt-home.XXXXXX")"
  export MUSEDESK_HOME="${AUTO_TMP_HOME}"
fi

export VITE_PORT="${VITE_PORT:-5179}"
export VITE_API_TARGET="${VITE_API_TARGET:-http://127.0.0.1:18080}"

run_with_flock() {
  python3 - "${LOCK_FILE}" "$@" <<'PY'
import fcntl
import os
import subprocess
import sys

lock_path = sys.argv[1]
cmd = sys.argv[2:]
os.makedirs(os.path.dirname(lock_path) or "/tmp", exist_ok=True)
fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
try:
    fcntl.flock(fd, fcntl.LOCK_EX)
    os.ftruncate(fd, 0)
    os.write(fd, f"{os.getpid()}\n".encode("utf-8"))
    proc = subprocess.run(cmd)
    sys.exit(proc.returncode)
finally:
    try:
        fcntl.flock(fd, fcntl.LOCK_UN)
    except OSError:
        pass
    os.close(fd)
PY
}

run_cloud_overlay_check() {
  if [ ! -d "${CLOUD_REPO}/web-pro" ]; then
    echo "[wt-gate] SKIP cloud overlay: ${CLOUD_REPO}/web-pro not found"
    return 0
  fi
  echo "[wt-gate] Running musedesk-cloud web-pro overlay build & zero-admin-leak check..."
  WT_TMP_OVERLAY="$(mktemp -d "${TMPDIR:-/tmp}/musedesk-cloud-overlay.XXXXXX")"
  trap 'if [ -n "${WT_TMP_OVERLAY:-}" ] && [ -d "${WT_TMP_OVERLAY}" ]; then rm -rf "${WT_TMP_OVERLAY}"; fi' EXIT INT TERM
  mkdir -p "${WT_TMP_OVERLAY}/web"
  ln -s "${REPO_ROOT}/packages" "${WT_TMP_OVERLAY}/packages"
  cp -R "${REPO_ROOT}/web/." "${WT_TMP_OVERLAY}/web/"
  rm -rf "${WT_TMP_OVERLAY}/web/dist" "${WT_TMP_OVERLAY}/web/node_modules"
  ln -s "${REPO_ROOT}/web/node_modules" "${WT_TMP_OVERLAY}/web/node_modules"
  cp -R "${CLOUD_REPO}/web-pro/." "${WT_TMP_OVERLAY}/web/"
  (cd "${WT_TMP_OVERLAY}/web" && npx tsc --noEmit && npm run build)
  if [ ! -d "${WT_TMP_OVERLAY}/web/dist" ] || [ -z "$(find "${WT_TMP_OVERLAY}/web/dist" -type f)" ]; then
    echo "[wt-gate] FAILED: cloud overlay build produced no dist artifacts!" >&2
    return 1
  fi
  local leak_files leak_cnt
  leak_files="$(grep -rlE "admin\.musedesk\.cc|/api/admin/|AdminLoginPage|AdminDashboard|AdminConsole" "${WT_TMP_OVERLAY}/web/dist" || true)"
  leak_cnt=0
  if [ -n "${leak_files}" ]; then
    leak_cnt="$(printf '%s\n' "${leak_files}" | wc -l | tr -d ' ')"
  fi
  echo "[wt-gate] CLOUD_OVERLAY_PUBLIC_ADMIN_LEAK_COUNT=${leak_cnt}"
  if [ "${leak_cnt}" -ne 0 ]; then
    echo "[wt-gate] FAILED: detected admin leakage in public cloud overlay bundle!" >&2
    return 1
  fi
  rm -rf "${WT_TMP_OVERLAY}"
  WT_TMP_OVERLAY=""
}

case "${1:-check}" in
  exec)
    shift
    if [ "$#" -eq 0 ]; then
      echo "[wt-gate] usage: wt-gate.sh exec <cmd...>" >&2
      exit 2
    fi
    run_with_flock "$@"
    ;;
  vite-port-check)
    # Smoke-test Vite with strictPort: true on VITE_PORT; exits non-zero immediately if port is busy.
    run_with_flock env REPO_ROOT="${REPO_ROOT}" VITE_PORT="${VITE_PORT}" bash -c 'set -euo pipefail; cd "${REPO_ROOT}/web" && npx vite --host 127.0.0.1 --port "${VITE_PORT}" --strictPort'
    ;;
  cloud-overlay)
    run_with_flock env REPO_ROOT="${REPO_ROOT}" CLOUD_REPO="${CLOUD_REPO}" bash -c "set -euo pipefail; $(declare -f run_cloud_overlay_check); run_cloud_overlay_check"
    ;;
  check)
    echo "[wt-gate] MUSEDESK_HOME=${MUSEDESK_HOME} VITE_PORT=${VITE_PORT} LOCK_FILE=${LOCK_FILE}"
    run_with_flock env REPO_ROOT="${REPO_ROOT}" bash -c 'set -euo pipefail; cd "${REPO_ROOT}" && make check'
    if [ "${WT_SKIP_CLOUD_OVERLAY:-0}" != "1" ]; then
      run_with_flock env REPO_ROOT="${REPO_ROOT}" CLOUD_REPO="${CLOUD_REPO}" bash -c "set -euo pipefail; $(declare -f run_cloud_overlay_check); run_cloud_overlay_check"
    fi
    echo "[wt-gate] ALL WORKTREE GATES PASSED"
    ;;
  *)
    echo "[wt-gate] unknown subcommand: $1 (supported: check | exec <cmd...> | cloud-overlay | vite-port-check)" >&2
    exit 2
    ;;
esac
