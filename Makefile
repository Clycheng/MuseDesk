SHELL := /usr/bin/env bash
.SHELLFLAGS := -euo pipefail -c

GOPATH_BIN := $(shell go env GOPATH 2>/dev/null)/bin
GOLANGCI_LINT := $(shell command -v golangci-lint 2>/dev/null || (test -x "$(GOPATH_BIN)/golangci-lint" && echo "$(GOPATH_BIN)/golangci-lint"))
BIOME := ./web/node_modules/.bin/biome

.PHONY: help check check-web check-go lint-web test-core test-web copy-lint build-web lint-go test-go size-ratchet wt-gate

help:
	@echo "MuseDesk Quality Gate Targets:"
	@echo "  make check         Run full CI quality gate (Biome, core tests, web typecheck/Vitest/build, copy-lint, golangci-lint, Go -race, size-ratchet)"
	@echo "  make check-web     Run web/core quality gate (Biome, core tests, web typecheck/Vitest, copy-lint, size-ratchet)"
	@echo "  make check-go      Run Go quality gate (golangci-lint, Go vet/-race, size-ratchet)"
	@echo "  make lint-web      Run Biome checks on web/ and packages/core/"
	@echo "  make test-core     Run packages/core contract tests"
	@echo "  make test-web      Run web TypeScript typecheck + Vitest unit tests"
	@echo "  make copy-lint     Run copy governance lint + unit tests (scripts/copy-lint.mjs)"
	@echo "  make build-web     Run web production build"
	@echo "  make lint-go       Run incremental golangci-lint on node/ and relay/"
	@echo "  make test-go       Run go vet + go test -race on node/ and relay/"
	@echo "  make size-ratchet  Run file-size ratchet gate (scripts/size-ratchet.mjs)"
	@echo "  make wt-gate       Run isolated worktree gate (scripts/wt-gate.sh)"

check: lint-web test-core test-web copy-lint build-web lint-go test-go size-ratchet
	@echo "[make check] ALL GATES PASSED"

check-web: lint-web test-core test-web copy-lint size-ratchet
	@echo "[make check-web] WEB GATES PASSED"

check-go: lint-go test-go size-ratchet
	@echo "[make check-go] GO GATES PASSED"

lint-web:
	@test -x "$(BIOME)" || (echo "[lint-web] Missing Biome binary at $(BIOME). Run 'cd web && npm install'." >&2; exit 1)
	"$(BIOME)" check --config-path .

test-core:
	node --experimental-strip-types --test packages/core/tests/*.test.ts

test-web:
	cd web && npm run typecheck && npm run test

copy-lint:
	node scripts/copy-lint.mjs web/src README.md README.zh-CN.md && node --test scripts/copy-lint.test.mjs

build-web:
	cd web && npm run build

lint-go:
	@if [ -z "$(GOLANGCI_LINT)" ]; then \
		echo "[lint-go] golangci-lint not found in PATH or $(GOPATH_BIN)." >&2; \
		echo "Install with: go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.16.0" >&2; \
		exit 1; \
	fi
	@BASE_REV="$${LINT_BASE_REV:-}"; \
	if [ -n "$$BASE_REV" ] && ! git rev-parse --verify "$$BASE_REV^{commit}" >/dev/null 2>&1; then \
		echo "[lint-go] Invalid LINT_BASE_REV=$$BASE_REV" >&2; \
		exit 1; \
	fi; \
	if [ -z "$$BASE_REV" ] && [ -n "$${GITHUB_BASE_REF:-}" ] && git rev-parse --verify "origin/$${GITHUB_BASE_REF}^{commit}" >/dev/null 2>&1; then \
		BASE_REV="$$(git merge-base "origin/$${GITHUB_BASE_REF}" HEAD 2>/dev/null || echo "origin/$${GITHUB_BASE_REF}")"; \
	elif [ -z "$$BASE_REV" ] && git rev-parse --verify "origin/main^{commit}" >/dev/null 2>&1; then \
		HEAD_SHA="$$(git rev-parse HEAD)"; \
		ORIGIN_SHA="$$(git rev-parse origin/main)"; \
		if [ "$$HEAD_SHA" != "$$ORIGIN_SHA" ]; then \
			MB="$$(git merge-base origin/main HEAD 2>/dev/null || true)"; \
			if [ -n "$$MB" ] && [ "$$MB" != "$$HEAD_SHA" ]; then \
				BASE_REV="$$MB"; \
			elif [ -z "$$(git status --porcelain)" ] && git rev-parse --verify HEAD~1 >/dev/null 2>&1; then \
				BASE_REV="HEAD~1"; \
			else \
				BASE_REV="HEAD"; \
			fi; \
		elif [ -z "$$(git status --porcelain)" ] && git rev-parse --verify HEAD~1 >/dev/null 2>&1; then \
			BASE_REV="HEAD~1"; \
		else \
			BASE_REV="HEAD"; \
		fi; \
	elif [ -z "$$BASE_REV" ] && [ -z "$$(git status --porcelain)" ] && git rev-parse --verify HEAD~1 >/dev/null 2>&1; then \
		BASE_REV="HEAD~1"; \
	elif [ -z "$$BASE_REV" ] && git rev-parse --verify HEAD >/dev/null 2>&1; then \
		BASE_REV="HEAD"; \
	fi; \
	LINT_ARGS=(run --config ../.golangci.yml); \
	if [ -n "$$BASE_REV" ]; then \
		echo "[lint-go] Running golangci-lint ($$($(GOLANGCI_LINT) --version | head -n1)) with --new-from-rev=$$BASE_REV"; \
		LINT_ARGS+=(--new-from-rev="$$BASE_REV"); \
	else \
		echo "[lint-go] Running golangci-lint (clean clone fallback)"; \
	fi; \
	(cd node && "$(GOLANGCI_LINT)" "$${LINT_ARGS[@]}" ./...) && \
	(cd relay && "$(GOLANGCI_LINT)" "$${LINT_ARGS[@]}" ./...)

test-go:
	cd node && go vet ./... && go test -race -count=1 ./...
	cd relay && go vet ./... && go test -race -count=1 ./...

size-ratchet:
	node scripts/size-ratchet.mjs

wt-gate:
	bash scripts/wt-gate.sh check
