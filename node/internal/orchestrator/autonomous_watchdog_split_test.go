package orchestrator

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestAutonomousSignalsParsingAndExcerptCleaning(t *testing.T) {
	// parseTurnEndSignal ignores fenced code blocks and recognizes bold/CN punctuation outside code.
	fenced := "```text\nTURN_END: done\n```\n仍在推进中"
	if got := parseTurnEndSignal(fenced); got != "" {
		t.Fatalf("expected fenced TURN_END ignored, got %q", got)
	}
	if got := parseTurnEndSignal("结论如下\n**TURN_END**：await_user。"); got != "await_user" {
		t.Fatalf("expected await_user, got %q", got)
	}
	if got := parseTurnEndSignal("交付完毕\nTURN_END: done!"); got != "done" {
		t.Fatalf("expected done, got %q", got)
	}

	// hasStageTransitionMarker matches both English markers and CN progress phrases.
	if !hasStageTransitionMarker("PR #42 ready") || !hasStageTransitionMarker("单测已通过，交付物已写入") {
		t.Fatalf("expected stage transition marker match")
	}
	if hasStageTransitionMarker("普通讨论信息") {
		t.Fatalf("unexpected stage transition marker on plain chat")
	}

	// cleanRelayExcerptText strips fences/blockquotes, preserves inline code, flattens markdown links.
	raw := "> quoted line\n```go\nfmt.Println(\"hidden\")\n```\n修改 `watchdog.go` 见 [文档](https://example.com)"
	cleaned := cleanRelayExcerptText(raw)
	if strings.Contains(cleaned, "quoted") || strings.Contains(cleaned, "hidden") {
		t.Fatalf("expected fence and blockquote stripped, got %q", cleaned)
	}
	if !strings.Contains(cleaned, "watchdog.go") || !strings.Contains(cleaned, "文档") || strings.Contains(cleaned, "https://") {
		t.Fatalf("expected inline code preserved and link flattened, got %q", cleaned)
	}

	// Header detection and line normalization.
	if !isPureSectionHeaderLine("### 标题") || !isPureSectionHeaderLine("【产出】") || !isPureSectionHeaderLine("**摘要**：") || isPureSectionHeaderLine("正文内容") {
		t.Fatalf("isPureSectionHeaderLine mismatch")
	}
	if got := normalizeExcerptLine("- **核心**   |  `ok` |"); got != "核心 | `ok`" {
		t.Fatalf("normalizeExcerptLine got %q", got)
	}
	if got := normalizeExcerptLine("| **表头**  __内容__ |"); got != "表头 内容" {
		t.Fatalf("normalizeExcerptLine table row got %q", got)
	}
}

func TestAutonomousWatchdogStallDetectionAndLifecycleRace(t *testing.T) {
	nowMs := int64(200_000)
	if isThreadRunStalledAt(storage.ThreadRunRow{StallTimeoutSec: 0, LastProgressAt: 1000}, nowMs) {
		t.Fatalf("non-positive StallTimeoutSec should never stall")
	}
	if isThreadRunStalledAt(storage.ThreadRunRow{StallTimeoutSec: 60, LastProgressAt: 100_000, LastNudgeAt: 160_000}, nowMs) {
		t.Fatalf("recent LastNudgeAt should prevent premature stall")
	}
	if !isThreadRunStalledAt(storage.ThreadRunRow{StallTimeoutSec: 60, UpdatedAt: 130_000}, nowMs) {
		t.Fatalf("fallback to UpdatedAt should detect stall")
	}

	// spawnBG respects closed flag; withBaseContext propagates base cancellation.
	baseCtx, baseCancel := context.WithCancel(context.Background())
	o := &Orchestrator{baseCtx: baseCtx}
	done := make(chan struct{})
	if !o.spawnBG(func() { close(done) }) {
		t.Fatalf("spawnBG should launch when open")
	}
	<-done
	o.bgWG.Wait()

	derived, derivedCancel := o.withBaseContext(context.Background())
	defer derivedCancel()
	baseCancel()
	select {
	case <-derived.Done():
	case <-time.After(time.Second):
		t.Fatalf("withBaseContext should propagate base cancellation")
	}

	o.mu.Lock()
	o.closed = true
	o.mu.Unlock()
	if o.spawnBG(func() {}) {
		t.Fatalf("spawnBG must refuse after closed")
	}
}

func TestAutonomousBrokenChainCancelAndWorkflowMetaRace(t *testing.T) {
	o := &Orchestrator{baseCtx: context.Background()}
	var canceled bool
	o.auto.brokenChainCancels = map[string]context.CancelFunc{"th_1": func() { canceled = true }}
	o.cancelBrokenChainTimer("th_1")
	if !canceled || o.auto.brokenChainGen["th_1"] != 1 {
		t.Fatalf("cancelBrokenChainTimer failed: canceled=%v gen=%d", canceled, o.auto.brokenChainGen["th_1"])
	}

	o.mu.Lock()
	o.auto.workflowRecoverySystem = map[string]bool{"th_1": true}
	o.cancelThreadAutonomousLocked("th_1")
	o.mu.Unlock()
	if o.auto.brokenChainGen["th_1"] != 2 || o.isWorkflowRecoverySystem("th_1") {
		t.Fatalf("cancelThreadAutonomousLocked did not bump gen or clear recovery flag")
	}

	// Concurrent workflowTurnMeta reads & recovery flag mutations under -race.
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			o.mu.Lock()
			o.auto.workflowRecoverySystem["th_race"] = true
			o.mu.Unlock()
			_ = o.workflowTurnMeta("th_race")
		}()
		go func() {
			defer wg.Done()
			o.clearWorkflowRecoverySystem("th_race")
			_ = o.workflowTurnMeta("th_race")
		}()
	}
	wg.Wait()
	if meta := o.workflowTurnMeta("th_other"); meta.TriggerMode != "user" {
		t.Fatalf("expected user trigger mode by default, got %+v", meta)
	}
}
