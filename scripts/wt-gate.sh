#!/usr/bin/env bash
set -euo pipefail

# MuseDesk Worktree Gate (wt-gate.sh)
# Enforces:
#   1. Isolated temporary MUSEDESK_HOME (hard-refuses $HOME/.musedesk) with trap cleanup
#   2. Split web/go fcntl.flock memory guards (safe across SIGKILL; web & go worktrees run in parallel)
#   3. Strict non-drifting VITE_PORT (strictPort: true)
#   4. Diff-layered scope detection (auto -> web | go | all; --scope=all / --full forces full gate)
#      and deduplicated Vite build when cloud-overlay runs
#   5. Content-addressed git tree hash green-receipt cache (v2, keyed by scope + treeHash + cloudHash)
#      with <1s `verify-receipt` for reviewers/QA

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
LOCK_WEB="${WT_GATE_LOCK_WEB:-${WT_GATE_LOCK_FILE:-/tmp/musedesk-wt-gate-web.lock}}"
LOCK_GO="${WT_GATE_LOCK_GO:-${WT_GATE_LOCK_FILE:-/tmp/musedesk-wt-gate-go.lock}}"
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
  local lock_path="$1"
  shift
  python3 - "${lock_path}" "$@" <<'PY'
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

detect_diff_scope() {
  python3 - "${REPO_ROOT}" "${WT_GATE_BASE_REF:-origin/main}" <<'PY'
import subprocess
import sys

repo_root, base_ref = sys.argv[1], sys.argv[2]

def git_lines(*args):
    p = subprocess.run(["git", "-C", repo_root, *args], capture_output=True, text=True)
    if p.returncode != 0:
        return []
    return [line.strip() for line in p.stdout.splitlines() if line.strip()]

files = set()
# Working tree & staged changes
files.update(git_lines("diff", "--name-only"))
files.update(git_lines("diff", "--cached", "--name-only"))
files.update(git_lines("ls-files", "--others", "--exclude-standard"))

# Committed branch diff vs merge-base with base_ref (fallback: main)
mb = git_lines("merge-base", base_ref, "HEAD") or git_lines("merge-base", "main", "HEAD")
if mb:
    files.update(git_lines("diff", "--name-only", f"{mb[0]}..HEAD"))

# Ignore transient node_modules symlinks if present
files = {f for f in files if f != "web/node_modules" and not f.startswith("web/node_modules/")}
if not files:
    print("all")
    sys.exit(0)

has_web = False
has_go = False
has_shared = False

for f in files:
    if f.startswith(("web/", "packages/core/")) or f in ("biome.json", "biome.jsonc"):
        has_web = True
    elif f.startswith(("node/", "relay/")) or f == ".golangci.yml":
        has_go = True
    elif f.endswith(".md") and not f.startswith(("node/", "web/", "packages/", "relay/")):
        # Root markdown docs only -> still run lightweight all? Treat as shared-safe -> all.
        has_shared = True
    else:
        has_shared = True

if has_shared or (has_web and has_go):
    print("all")
elif has_web:
    print("web")
elif has_go:
    print("go")
else:
    print("all")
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
  mkdir -p "${WT_TMP_OVERLAY}/web/src/plugins"
  cp -R "${CLOUD_REPO}/web-pro/." "${WT_TMP_OVERLAY}/web/src/plugins/"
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
  local scope="${1:-all}"
  local skip_overlay="${WT_SKIP_CLOUD_OVERLAY:-0}"
  if [ "${scope}" = "go" ]; then
    skip_overlay="1"
  fi
  python3 - "${REPO_ROOT}" "${CLOUD_REPO}" "${skip_overlay}" "${scope}" <<'PY'
import hashlib
import os
import subprocess
import sys
import tempfile

repo_root, cloud_repo, skip_overlay, scope = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]

with tempfile.NamedTemporaryFile(prefix="wt-gate-idx-", delete=True) as tf:
    tmp_idx = tf.name
try:
    env = os.environ.copy()
    env["GIT_INDEX_FILE"] = tmp_idx
    subprocess.run(["git", "-C", repo_root, "read-tree", "HEAD"], env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(["git", "-C", repo_root, "add", "-A"], env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    # Exclude transient worktree web/node_modules symlink if untracked
    subprocess.run(["git", "-C", repo_root, "rm", "--cached", "-q", "--ignore-unmatch", "web/node_modules"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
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

composite = hashlib.sha256(f"v2|{scope}|{tree_hash}|{cloud_hash}|{skip_overlay}".encode("utf-8")).hexdigest()
print(f"{composite} {tree_hash} {cloud_hash}")
PY
}

check_gate_receipt_cache() {
  local cache_key="$1" tree_hash="$2" cloud_hash="$3" scope="$4"
  local receipt="${CACHE_DIR}/${cache_key}.json"
  if [ ! -f "${receipt}" ]; then
    return 1
  fi
  python3 - "${receipt}" "${cache_key}" "${tree_hash}" "${cloud_hash}" "${scope}" "${CACHE_TTL_SEC}" <<'PY'
import hashlib
import json
import sys
import time

receipt, key, tree_hash, cloud_hash, scope, ttl_sec = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], int(sys.argv[6])
try:
    with open(receipt, "r", encoding="utf-8") as f:
        data = json.load(f)
except Exception:
    sys.exit(1)

if data.get("status") != "PASS":
    sys.exit(1)
if data.get("cacheKey") != key or data.get("treeHash") != tree_hash or data.get("cloudHash") != cloud_hash or data.get("scope") != scope:
    sys.exit(1)
passed_at = int(data.get("passedAt", 0))
if passed_at <= 0 or (time.time() - passed_at) > ttl_sec:
    sys.exit(1)
expected_digest = hashlib.sha256(f"v2|{scope}|{key}|{tree_hash}|{cloud_hash}|{passed_at}|PASS".encode("utf-8")).hexdigest()
if data.get("digest") != expected_digest:
    sys.exit(1)
sys.exit(0)
PY
}

write_gate_receipt_cache() {
  local cache_key="$1" tree_hash="$2" cloud_hash="$3" scope="$4"
  mkdir -p "${CACHE_DIR}"
  local receipt="${CACHE_DIR}/${cache_key}.json"
  python3 - "${receipt}" "${cache_key}" "${tree_hash}" "${cloud_hash}" "${scope}" "${REPO_ROOT}" <<'PY'
import hashlib
import json
import os
import sys
import time

receipt, key, tree_hash, cloud_hash, scope, repo_root = sys.argv[1:7]
passed_at = int(time.time())
digest = hashlib.sha256(f"v2|{scope}|{key}|{tree_hash}|{cloud_hash}|{passed_at}|PASS".encode("utf-8")).hexdigest()
payload = {
    "status": "PASS",
    "scope": scope,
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
  echo "[wt-gate] CACHE_WRITTEN scope=${scope} treeHash=${tree_hash} receipt=${receipt}"
}

resolve_scope() {
  local requested="${1:-auto}"
  case "${requested}" in
    auto)
      detect_diff_scope
      ;;
    web|go|all)
      echo "${requested}"
      ;;
    *)
      echo "[wt-gate] invalid scope '${requested}' (expected: auto | web | go | all)" >&2
      exit 2
      ;;
  esac
}

case "${1:-check}" in
  exec)
    shift
    if [ "$#" -eq 0 ]; then
      echo "[wt-gate] usage: wt-gate.sh exec <cmd...>" >&2
      exit 2
    fi
    run_with_flock "${LOCK_WEB}" "$@"
    ;;
  detect-scope)
    detect_diff_scope
    ;;
  tree-hash)
    SCOPE="$(resolve_scope "${2:-all}")"
    compute_workspace_tree_hash "${SCOPE}"
    ;;
  verify-receipt)
    shift || true
    REQ_SCOPE="auto"
    for arg in "$@"; do
      case "${arg}" in
        --full) REQ_SCOPE="all" ;;
        --scope=*) REQ_SCOPE="${arg#--scope=}" ;;
      esac
    done
    SCOPE="$(resolve_scope "${REQ_SCOPE}")"
    read -r CACHE_KEY TREE_HASH CLOUD_HASH < <(compute_workspace_tree_hash "${SCOPE}")
    if check_gate_receipt_cache "${CACHE_KEY}" "${TREE_HASH}" "${CLOUD_HASH}" "${SCOPE}"; then
      echo "[wt-gate] RECEIPT_VALID scope=${SCOPE} treeHash=${TREE_HASH} receipt=${CACHE_DIR}/${CACHE_KEY}.json"
      exit 0
    fi
    # A full ("all") receipt also satisfies narrower "web" or "go" queries for the same treeHash.
    if [ "${SCOPE}" != "all" ]; then
      read -r ALL_KEY ALL_TREE ALL_CLOUD < <(compute_workspace_tree_hash "all")
      if check_gate_receipt_cache "${ALL_KEY}" "${ALL_TREE}" "${ALL_CLOUD}" "all"; then
        echo "[wt-gate] RECEIPT_VALID scope=all(covers ${SCOPE}) treeHash=${ALL_TREE} receipt=${CACHE_DIR}/${ALL_KEY}.json"
        exit 0
      fi
    fi
    echo "[wt-gate] RECEIPT_MISS scope=${SCOPE} treeHash=${TREE_HASH}" >&2
    exit 1
    ;;
  vite-port-check)
    # Smoke-test Vite with strictPort: true on VITE_PORT; exits non-zero immediately if port is busy.
    run_with_flock "${LOCK_WEB}" env REPO_ROOT="${REPO_ROOT}" VITE_PORT="${VITE_PORT}" bash -c 'set -euo pipefail; cd "${REPO_ROOT}/web" && npx vite --host 127.0.0.1 --port "${VITE_PORT}" --strictPort'
    ;;
  cloud-overlay)
    run_with_flock "${LOCK_WEB}" env REPO_ROOT="${REPO_ROOT}" CLOUD_REPO="${CLOUD_REPO}" bash -c "set -euo pipefail; $(declare -f run_cloud_overlay_check); run_cloud_overlay_check"
    ;;
  check)
    shift || true
    NO_CACHE="${WT_GATE_NO_CACHE:-0}"
    REQ_SCOPE="${WT_GATE_SCOPE:-auto}"
    for arg in "$@"; do
      case "${arg}" in
        --no-cache) NO_CACHE="1" ;;
        --full) REQ_SCOPE="all" ;;
        --scope=*) REQ_SCOPE="${arg#--scope=}" ;;
      esac
    done
    SCOPE="$(resolve_scope "${REQ_SCOPE}")"
    read -r CACHE_KEY TREE_HASH CLOUD_HASH < <(compute_workspace_tree_hash "${SCOPE}")
    echo "[wt-gate] SCOPE=${SCOPE} MUSEDESK_HOME=${MUSEDESK_HOME} VITE_PORT=${VITE_PORT} LOCK_WEB=${LOCK_WEB} LOCK_GO=${LOCK_GO} TREE_HASH=${TREE_HASH}"
    if [ "${NO_CACHE}" != "1" ]; then
      if check_gate_receipt_cache "${CACHE_KEY}" "${TREE_HASH}" "${CLOUD_HASH}" "${SCOPE}"; then
        echo "[wt-gate] CACHE_HIT scope=${SCOPE} treeHash=${TREE_HASH} receipt=${CACHE_DIR}/${CACHE_KEY}.json (pass --no-cache to force full run)"
        echo "[wt-gate] ALL WORKTREE GATES PASSED"
        exit 0
      fi
      if [ "${SCOPE}" != "all" ]; then
        read -r ALL_KEY ALL_TREE ALL_CLOUD < <(compute_workspace_tree_hash "all")
        if check_gate_receipt_cache "${ALL_KEY}" "${ALL_TREE}" "${ALL_CLOUD}" "all"; then
          echo "[wt-gate] CACHE_HIT scope=all(covers ${SCOPE}) treeHash=${ALL_TREE} receipt=${CACHE_DIR}/${ALL_KEY}.json"
          echo "[wt-gate] ALL WORKTREE GATES PASSED"
          exit 0
        fi
      fi
    fi

    if [ "${SCOPE}" = "web" ]; then
      run_with_flock "${LOCK_WEB}" env REPO_ROOT="${REPO_ROOT}" CLOUD_REPO="${CLOUD_REPO}" WT_SKIP_CLOUD_OVERLAY="${WT_SKIP_CLOUD_OVERLAY:-0}" bash -c "set -euo pipefail; $(declare -f run_cloud_overlay_check); cd \"\${REPO_ROOT}\" && make check-web; if [ \"\${WT_SKIP_CLOUD_OVERLAY}\" != '1' ] && [ -d \"\${CLOUD_REPO}/web-pro\" ]; then run_cloud_overlay_check; else make build-web; fi"
    elif [ "${SCOPE}" = "go" ]; then
      run_with_flock "${LOCK_GO}" env REPO_ROOT="${REPO_ROOT}" bash -c 'set -euo pipefail; cd "${REPO_ROOT}" && make check-go'
    else
      # Full scope: run web checks + overlay (or build-web) under LOCK_WEB, and Go checks under LOCK_GO.
      run_with_flock "${LOCK_WEB}" env REPO_ROOT="${REPO_ROOT}" CLOUD_REPO="${CLOUD_REPO}" WT_SKIP_CLOUD_OVERLAY="${WT_SKIP_CLOUD_OVERLAY:-0}" bash -c "set -euo pipefail; $(declare -f run_cloud_overlay_check); cd \"\${REPO_ROOT}\" && make check-web && make build-web; if [ \"\${WT_SKIP_CLOUD_OVERLAY}\" != '1' ]; then run_cloud_overlay_check; fi"
      run_with_flock "${LOCK_GO}" env REPO_ROOT="${REPO_ROOT}" bash -c 'set -euo pipefail; cd "${REPO_ROOT}" && make check-go'
    fi

    write_gate_receipt_cache "${CACHE_KEY}" "${TREE_HASH}" "${CLOUD_HASH}" "${SCOPE}"
    echo "[wt-gate] ALL WORKTREE GATES PASSED"
    ;;
  *)
    echo "[wt-gate] unknown subcommand: $1 (supported: check [--no-cache] [--full|--scope=auto|web|go|all] | verify-receipt [--full|--scope=...] | detect-scope | tree-hash [scope] | exec <cmd...> | cloud-overlay | vite-port-check)" >&2
    exit 2
    ;;
esac
