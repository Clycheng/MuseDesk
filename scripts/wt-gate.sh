#!/usr/bin/env bash
set -euo pipefail

# MuseDesk Worktree Gate (wt-gate.sh)
# Enforces:
#   1. Isolated temporary MUSEDESK_HOME (hard-refuses $HOME/.musedesk) with trap cleanup
#   2. Cross-process fcntl.flock memory guard (safe across SIGKILL / kill -9)
#   3. Strict non-drifting VITE_PORT (strictPort: true)
#   4. Full `make check` + optional musedesk-cloud overlay zero-leak build check
#   5. Content-addressed git tree hash green-receipt cache (bypass with --no-cache)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
LOCK_FILE="${WT_GATE_LOCK_FILE:-/tmp/musedesk-wt-gate.lock}"
CLOUD_REPO="${CLOUD_REPO_DIR:-$(cd "${REPO_ROOT}/.." && pwd)/musedesk-cloud}"
CACHE_DIR="${WT_GATE_CACHE_DIR:-/tmp/musedesk-wt-gate-cache}"
CACHE_TTL_SEC="${WT_GATE_CACHE_TTL_SEC:-43200}"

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

compute_workspace_tree_hash() {
  python3 - "${REPO_ROOT}" "${CLOUD_REPO}" "${WT_SKIP_CLOUD_OVERLAY:-0}" <<'PY'
import hashlib
import os
import subprocess
import sys
import tempfile

repo_root, cloud_repo, skip_overlay = sys.argv[1], sys.argv[2], sys.argv[3]

with tempfile.NamedTemporaryFile(prefix="wt-gate-idx-", delete=True) as tf:
    tmp_idx = tf.name
try:
    env = os.environ.copy()
    env["GIT_INDEX_FILE"] = tmp_idx
    subprocess.run(["git", "-C", repo_root, "read-tree", "HEAD"], env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(["git", "-C", repo_root, "add", "-A"], env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    tree_hash = subprocess.check_output(["git", "-C", repo_root, "write-tree"], env=env, text=True).strip()
finally:
    if os.path.exists(tmp_idx):
        try:
            os.remove(tmp_idx)
        except OSError:
            pass

cloud_hash = "skipped"
web_pro = os.path.join(cloud_repo, "web-pro")
if skip_overlay != "1" and os.path.isdir(web_pro):
    h = hashlib.sha256()
    for root, dirs, files in os.walk(web_pro):
        dirs[:] = sorted(d for d in dirs if d not in (".git", "node_modules", "dist"))
        for fn in sorted(files):
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, web_pro)
            h.update(rel.encode("utf-8"))
            h.update(b"\0")
            with open(full, "rb") as f:
                h.update(f.read())
            h.update(b"\0")
    cloud_hash = h.hexdigest()

composite = hashlib.sha256(f"v1|{tree_hash}|{cloud_hash}|{skip_overlay}".encode("utf-8")).hexdigest()
print(f"{composite} {tree_hash} {cloud_hash}")
PY
}

check_gate_receipt_cache() {
  local cache_key="$1" tree_hash="$2" cloud_hash="$3"
  local receipt="${CACHE_DIR}/${cache_key}.json"
  if [ ! -f "${receipt}" ]; then
    return 1
  fi
  python3 - "${receipt}" "${cache_key}" "${tree_hash}" "${cloud_hash}" "${CACHE_TTL_SEC}" <<'PY'
import hashlib
import json
import sys
import time

receipt, key, tree_hash, cloud_hash, ttl_sec = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5])
try:
    with open(receipt, "r", encoding="utf-8") as f:
        data = json.load(f)
except Exception:
    sys.exit(1)

if data.get("status") != "PASS":
    sys.exit(1)
if data.get("cacheKey") != key or data.get("treeHash") != tree_hash or data.get("cloudHash") != cloud_hash:
    sys.exit(1)
passed_at = int(data.get("passedAt", 0))
if passed_at <= 0 or (time.time() - passed_at) > ttl_sec:
    sys.exit(1)
expected_digest = hashlib.sha256(f"v1|{key}|{tree_hash}|{cloud_hash}|{passed_at}|PASS".encode("utf-8")).hexdigest()
if data.get("digest") != expected_digest:
    sys.exit(1)
sys.exit(0)
PY
}

write_gate_receipt_cache() {
  local cache_key="$1" tree_hash="$2" cloud_hash="$3"
  mkdir -p "${CACHE_DIR}"
  local receipt="${CACHE_DIR}/${cache_key}.json"
  python3 - "${receipt}" "${cache_key}" "${tree_hash}" "${cloud_hash}" "${REPO_ROOT}" <<'PY'
import hashlib
import json
import os
import sys
import time

receipt, key, tree_hash, cloud_hash, repo_root = sys.argv[1:6]
passed_at = int(time.time())
digest = hashlib.sha256(f"v1|{key}|{tree_hash}|{cloud_hash}|{passed_at}|PASS".encode("utf-8")).hexdigest()
payload = {
    "status": "PASS",
    "cacheKey": key,
    "treeHash": tree_hash,
    "cloudHash": cloud_hash,
    "repoRoot": repo_root,
    "passedAt": passed_at,
    "digest": digest,
}
tmp = receipt + f".tmp.{os.getpid()}"
with open(tmp, "w", encoding="utf-8") as f:
    json.dump(payload, f, indent=2)
os.replace(tmp, receipt)
PY
  echo "[wt-gate] CACHE_WRITTEN treeHash=${tree_hash} receipt=${receipt}"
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
  tree-hash)
    compute_workspace_tree_hash
    ;;
  vite-port-check)
    # Smoke-test Vite with strictPort: true on VITE_PORT; exits non-zero immediately if port is busy.
    run_with_flock env REPO_ROOT="${REPO_ROOT}" VITE_PORT="${VITE_PORT}" bash -c 'set -euo pipefail; cd "${REPO_ROOT}/web" && npx vite --host 127.0.0.1 --port "${VITE_PORT}" --strictPort'
    ;;
  cloud-overlay)
    run_with_flock env REPO_ROOT="${REPO_ROOT}" CLOUD_REPO="${CLOUD_REPO}" bash -c "set -euo pipefail; $(declare -f run_cloud_overlay_check); run_cloud_overlay_check"
    ;;
  check)
    shift || true
    NO_CACHE="${WT_GATE_NO_CACHE:-0}"
    for arg in "$@"; do
      if [ "${arg}" = "--no-cache" ]; then
        NO_CACHE="1"
      fi
    done
    read -r CACHE_KEY TREE_HASH CLOUD_HASH < <(compute_workspace_tree_hash)
    echo "[wt-gate] MUSEDESK_HOME=${MUSEDESK_HOME} VITE_PORT=${VITE_PORT} LOCK_FILE=${LOCK_FILE} TREE_HASH=${TREE_HASH}"
    if [ "${NO_CACHE}" != "1" ] && check_gate_receipt_cache "${CACHE_KEY}" "${TREE_HASH}" "${CLOUD_HASH}"; then
      echo "[wt-gate] CACHE_HIT treeHash=${TREE_HASH} receipt=${CACHE_DIR}/${CACHE_KEY}.json (pass --no-cache to force full run)"
      echo "[wt-gate] ALL WORKTREE GATES PASSED"
      exit 0
    fi
    run_with_flock env REPO_ROOT="${REPO_ROOT}" bash -c 'set -euo pipefail; cd "${REPO_ROOT}" && make check'
    if [ "${WT_SKIP_CLOUD_OVERLAY:-0}" != "1" ]; then
      run_with_flock env REPO_ROOT="${REPO_ROOT}" CLOUD_REPO="${CLOUD_REPO}" bash -c "set -euo pipefail; $(declare -f run_cloud_overlay_check); run_cloud_overlay_check"
    fi
    write_gate_receipt_cache "${CACHE_KEY}" "${TREE_HASH}" "${CLOUD_HASH}"
    echo "[wt-gate] ALL WORKTREE GATES PASSED"
    ;;
  *)
    echo "[wt-gate] unknown subcommand: $1 (supported: check [--no-cache] | tree-hash | exec <cmd...> | cloud-overlay | vite-port-check)" >&2
    exit 2
    ;;
esac
