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
  local tmp_overlay
  tmp_overlay="$(mktemp -d "${TMPDIR:-/tmp}/musedesk-cloud-overlay.XXXXXX")"
  trap 'rm -rf "${tmp_overlay}"' RETURN
  mkdir -p "${tmp_overlay}/web"
  ln -s "${REPO_ROOT}/packages" "${tmp_overlay}/packages"
  cp -R "${REPO_ROOT}/web/." "${tmp_overlay}/web/"
  rm -rf "${tmp_overlay}/web/dist" "${tmp_overlay}/web/node_modules"
  ln -s "${REPO_ROOT}/web/node_modules" "${tmp_overlay}/web/node_modules"
  cp -R "${CLOUD_REPO}/web-pro/." "${tmp_overlay}/web/"
  (cd "${tmp_overlay}/web" && npx tsc --noEmit && npm run build)
  local leak_cnt
  leak_cnt="$( (grep -rlE "admin\.musedesk\.cc|/api/admin/|AdminLoginPage|AdminDashboard" "${tmp_overlay}/web/dist" 2>/dev/null || true) | wc -l | tr -d ' ' )"
  echo "[wt-gate] CLOUD_OVERLAY_PUBLIC_ADMIN_LEAK_COUNT=${leak_cnt}"
  if [ "${leak_cnt}" -ne 0 ]; then
    echo "[wt-gate] FAILED: detected admin leakage in public cloud overlay bundle!" >&2
    return 1
  fi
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
    run_with_flock bash -c "cd '${REPO_ROOT}/web' && npx vite --host 127.0.0.1 --port '${VITE_PORT}' --strictPort"
    ;;
  cloud-overlay)
    run_with_flock bash -c "$(declare -f run_cloud_overlay_check); REPO_ROOT='${REPO_ROOT}'; CLOUD_REPO='${CLOUD_REPO}'; run_cloud_overlay_check"
    ;;
  check)
    echo "[wt-gate] MUSEDESK_HOME=${MUSEDESK_HOME} VITE_PORT=${VITE_PORT} LOCK_FILE=${LOCK_FILE}"
    run_with_flock bash -c "set -euo pipefail; cd '${REPO_ROOT}' && make check"
    if [ "${WT_SKIP_CLOUD_OVERLAY:-0}" != "1" ]; then
      run_with_flock bash -c "$(declare -f run_cloud_overlay_check); REPO_ROOT='${REPO_ROOT}'; CLOUD_REPO='${CLOUD_REPO}'; run_cloud_overlay_check"
    fi
    echo "[wt-gate] ALL WORKTREE GATES PASSED"
    ;;
  *)
    echo "[wt-gate] unknown subcommand: $1 (supported: check | exec <cmd...> | cloud-overlay | vite-port-check)" >&2
    exit 2
    ;;
esac
