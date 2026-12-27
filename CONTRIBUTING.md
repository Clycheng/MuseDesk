# Contributing to MuseDesk

Welcome! Keep contributions clean, modular, and mechanically verified before opening a PR.

## 1. One-Command Verification (`make check`)

Install dependencies once (`cd web && npm install`) and ensure `go` (1.24+) and `golangci-lint` (v2) are installed, then run from the repository root:

```bash
make check
```

`make check` executes the exact CI gate chain:
1. **Biome** lint check (`web/` + `packages/core/`)
2. **`packages/core`** contract tests
3. **`web`** TypeScript check (`tsc --noEmit`), **Vitest** unit tests, and production `vite build`
4. **`golangci-lint`** incremental check (`--new-from-rev`) on `node/` and `relay/`
5. **Go `-race`** tests (`go vet` + `go test -race ./...`) on `node/` and `relay/`
6. **File-size ratchet** (`scripts/size-ratchet.mjs`)

For parallel local worktrees, use `scripts/wt-gate.sh` to enforce isolated `MUSEDESK_HOME`, strict ports, and `flock` memory protection.

## 2. Directory Boundaries for New Code

- `packages/core/`: Platform-agnostic protocol types, wire mappers, and pure state/attention logic shared across Web and Mobile (zero DOM/React dependencies).
- `web/src/features/<domain>/`: Feature-scoped React UI, modals, and drawers (keep `WorkspacePage.tsx` layout-only and avoid adding business logic to legacy god-files).
- `web/src/stores/slices/`: Domain-scoped Zustand store slices.
- `node/internal/<domain>/`: Focused Go packages/files by domain (`orchestrator/`, `storage/`, `driver/`, `memorymcp/`, `skillhub/`).
- `relay/`: Self-hosted WebSocket relay (do not mix cloud billing or node runtime logic here).

## 3. File-Size & Test Redlines

- **Legacy giant files (`scripts/size-ratchet.json`)**: Strictly **ratchet-down only** (`actual <= baseline`). When splitting a file, lower its baseline in the same PR.
- **New non-test files**: TS/TSX soft warn at **400** lines, hard fail at **600** lines; Go soft warn at **500** lines, hard fail at **700** lines.
- **Tests required**: Any new state machine, protocol/wire mapper, store slice, permission boundary, or parser must ship with automated in-repo tests (`Vitest` / `node:test` / `go test -race`).

## Contributor License Agreement (CLA)

By submitting a Contribution (PR, patch, or code comment), you confirm that you have the right to submit it and grant **Clycheng / MuseDesk** a perpetual, worldwide, non-exclusive, irrevocable, royalty-free, transferable, and sublicensable copyright and patent license to use, modify, distribute, and relicense it under this repository's [LICENSE](./LICENSE), future open-source/source-available licenses, and commercial editions (MuseDesk Cloud / Enterprise).
