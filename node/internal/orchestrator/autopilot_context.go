package orchestrator

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	autopilotConstitutionMaxBytes, autopilotConstitutionMaxRunes = 32 * 1024, 2400
	autopilotMaxPreWaveSignals, autopilotMaxSignalLineRunes      = 5, 160
)

type autopilotWaveContext struct {
	ConstitutionPath, ConstitutionText string
	ConstitutionFound                  bool
	Signals                            []string
	SignalCount                        int
}

func clipRunesWithSuffix(s string, maxRunes int, suffix string) string {
	rs := []rune(strings.TrimSpace(s))
	if len(rs) <= maxRunes {
		return string(rs)
	}
	return string(rs[:maxRunes]) + suffix
}

func validateAutopilotConstitutionRelPath(raw string) (string, error) {
	cleanPath, err := protocol.ValidateAutopilotConstitutionPath(raw)
	if err != nil {
		return "", err
	}
	if err := config.ValidateUnsafeWindowsPath(cleanPath); err != nil {
		return "", err
	}
	if config.IsSensitiveLocalPath("/" + cleanPath) {
		return "", fmt.Errorf("constitutionPath targets sensitive path")
	}
	return cleanPath, nil
}

// readAutopilotConstitution loads a workspace-relative constitution file strictly read-only
// with path-traversal, sensitive-segment, and symlink-escape defenses. Must be called without locks.
func readAutopilotConstitution(wsRoot, relPath string) (cleanPath, text string, found bool) {
	cleanPath, err := validateAutopilotConstitutionRelPath(relPath)
	if err != nil {
		return protocol.DefaultAutopilotConstitutionPath, "", false
	}
	root := strings.TrimSpace(wsRoot)
	candidate := filepath.Join(root, filepath.FromSlash(cleanPath))
	if root == "" || !isEvolutionSubpath(root, candidate) || config.IsSensitiveLocalPath(candidate) {
		return cleanPath, "", false
	}
	realRoot, errRoot := filepath.EvalSymlinks(root)
	realTarget, errTarget := filepath.EvalSymlinks(candidate)
	if errRoot != nil || errTarget != nil || !isEvolutionSubpath(realRoot, realTarget) || config.IsSensitiveLocalPath(realTarget) {
		return cleanPath, "", false
	}
	info, err := os.Stat(realTarget)
	if err != nil || !info.Mode().IsRegular() {
		return cleanPath, "", false
	}
	f, err := os.Open(realTarget)
	if err != nil {
		return cleanPath, "", false
	}
	defer func() { _ = f.Close() }()
	raw, err := io.ReadAll(io.LimitReader(f, autopilotConstitutionMaxBytes))
	if err != nil {
		return cleanPath, "", false
	}
	return cleanPath, clipRunesWithSuffix(string(raw), autopilotConstitutionMaxRunes, "...(已截断)"), true
}

func severityRank(sev string) int {
	if strings.EqualFold(strings.TrimSpace(sev), "critical") {
		return 0
	}
	return 1
}

// collectAutopilotPreWaveSignals gathers strictly 0-Token, workspace_id-isolated health/defect signals.
// Never reads node-global recentErrors to prevent cross-workspace leakage.
func (o *Orchestrator) collectAutopilotPreWaveSignals(ctx context.Context, wsID string) []string {
	if o == nil {
		return nil
	}
	scope, merged := resolveEvolutionWS(wsID), map[string]storage.EvolutionDefectRow{}
	upsert := func(row storage.EvolutionDefectRow) {
		fp := firstNonEmpty(strings.TrimSpace(row.Fingerprint), strings.TrimSpace(row.SignalType)+":"+strings.TrimSpace(row.Title))
		if prev, exists := merged[fp]; !exists || severityRank(row.Severity) < severityRank(prev.Severity) || row.LastSeenAt > prev.LastSeenAt {
			merged[fp] = row
		}
	}
	for _, sig := range o.collectDeterministicPatrolSignals(ctx, scope, o.autopilotNow()) {
		upsert(sig)
	}
	if o.store != nil {
		if rows, err := o.store.ListEvolutionDefects(scope); err == nil {
			for _, d := range rows {
				if d.Status == storage.EvolutionDefectStatusOpen || d.Status == storage.EvolutionDefectStatusCandidate {
					upsert(d)
				}
			}
		}
	}
	list := make([]storage.EvolutionDefectRow, 0, len(merged))
	for _, row := range merged {
		list = append(list, row)
	}
	sort.Slice(list, func(i, j int) bool {
		if ri, rj := severityRank(list[i].Severity), severityRank(list[j].Severity); ri != rj {
			return ri < rj
		}
		if list[i].LastSeenAt != list[j].LastSeenAt {
			return list[i].LastSeenAt > list[j].LastSeenAt
		}
		return list[i].Fingerprint < list[j].Fingerprint
	})
	if len(list) > autopilotMaxPreWaveSignals {
		list = list[:autopilotMaxPreWaveSignals]
	}
	out := make([]string, 0, len(list))
	for _, item := range list {
		line := fmt.Sprintf("[%s] %s", firstNonEmpty(strings.ToLower(strings.TrimSpace(item.Severity)), "warn"), strings.TrimSpace(item.Title))
		if ev := strings.TrimSpace(item.Evidence); ev != "" {
			line += "（" + ev + "）"
		}
		out = append(out, clipRunesWithSuffix(line, autopilotMaxSignalLineRunes, "..."))
	}
	return out
}

func (o *Orchestrator) buildAutopilotWaveContext(ctx context.Context, threadID string, cfg protocol.ThreadAutopilotConfig) autopilotWaveContext {
	o.mu.Lock()
	var wsRoot, wsID string
	if th := o.threads[threadID]; th != nil {
		wsRoot, wsID = strings.TrimSpace(th.WorkspacePath), o.resolveThreadWorkspaceIDLocked(th)
	}
	wsRoot = firstNonEmpty(wsRoot, strings.TrimSpace(o.defaultWorkspace))
	o.mu.Unlock()
	cleanPath, text, found := readAutopilotConstitution(wsRoot, cfg.ConstitutionPath)
	signals := o.collectAutopilotPreWaveSignals(ctx, wsID)
	return autopilotWaveContext{ConstitutionPath: cleanPath, ConstitutionText: text, ConstitutionFound: found, Signals: signals, SignalCount: len(signals)}
}

func formatAutopilotWakeupPrompt(waveNo, wavesToday, maxWaves int, wctx autopilotWaveContext) string {
	var b strings.Builder
	fmt.Fprintf(&b, "【自动冷却续波】第 %d 波已冷却就绪（今日已完成 %d/%d 波），请带头人按看板队列启动下一波交付；完成后单独一行输出 `WAVE_DONE`。", waveNo, wavesToday, maxWaves)
	if wctx.ConstitutionFound && strings.TrimSpace(wctx.ConstitutionText) != "" {
		fmt.Fprintf(&b, "\n\n[群产品宪法: %s]\n%s", wctx.ConstitutionPath, wctx.ConstitutionText)
	}
	if len(wctx.Signals) > 0 {
		fmt.Fprintf(&b, "\n\n[启动前只读巡检信号 (%d 条)]", len(wctx.Signals))
		for _, sig := range wctx.Signals {
			fmt.Fprintf(&b, "\n- %s", sig)
		}
	}
	return b.String()
}

func (o *Orchestrator) applyAutopilotContextMeta(threadID, expectedPath string, constitutionFound bool, signalCount *int) {
	o.applyAutopilotContextSignals(threadID, expectedPath, constitutionFound, signalCount, nil)
}

func (o *Orchestrator) applyAutopilotContextSignals(threadID, expectedPath string, constitutionFound bool, signalCount *int, signals []string) {
	o.mu.Lock()
	if th := o.threads[threadID]; th != nil && th.Autopilot != nil {
		if expectedPath == "" || th.Autopilot.Config.ConstitutionPath == expectedPath {
			th.Autopilot.ConstitutionFound = constitutionFound
		}
		if signalCount != nil {
			th.Autopilot.LastSignalCount = *signalCount
			th.Autopilot.LastSignals = protocol.NormalizeAutopilotSignals(signals)
		}
	}
	o.mu.Unlock()
}

// PreviewAutopilotSignals performs a read-only, 0-token, workspace-isolated patrol scan outside locks
// and broadcasts updated constitution/signal preview metadata without mutating wave state or DB rows.
func (o *Orchestrator) PreviewAutopilotSignals(ctx context.Context, threadID string) {
	tid := strings.TrimSpace(threadID)
	if tid == "" || ctx.Err() != nil {
		return
	}
	ap, ok := o.loadThreadAutopilot(tid)
	if !ok {
		return
	}
	wctx := o.buildAutopilotWaveContext(ctx, tid, ap.Config)
	if ctx.Err() != nil {
		return
	}
	normSignals := protocol.NormalizeAutopilotSignals(wctx.Signals)
	o.mu.Lock()
	th := o.threads[tid]
	if th == nil || th.Type != "group" || th.Workflow != nil {
		o.mu.Unlock()
		return
	}
	if th.Autopilot == nil {
		th.Autopilot = ap.ToProtocol()
	}
	if wctx.ConstitutionPath == "" || th.Autopilot.Config.ConstitutionPath == wctx.ConstitutionPath {
		th.Autopilot.ConstitutionFound = wctx.ConstitutionFound
	}
	th.Autopilot.LastSignalCount = len(normSignals)
	th.Autopilot.LastSignals = normSignals
	o.mu.Unlock()
	if row, okRow := o.getOrInitThreadRunRow(tid); okRow {
		o.broadcastRuntimeState(row)
	}
	o.MarkSyncDirty()
}

func (o *Orchestrator) refreshAllAutopilotConstitutionStatus() {
	type target struct{ tid, wsRoot, cPath string }
	o.mu.Lock()
	var list []target
	for tid, th := range o.threads {
		if th == nil || th.Type != "group" || th.Workflow != nil || th.Autopilot == nil {
			continue
		}
		list = append(list, target{tid, firstNonEmpty(strings.TrimSpace(th.WorkspacePath), strings.TrimSpace(o.defaultWorkspace)), th.Autopilot.Config.ConstitutionPath})
	}
	o.mu.Unlock()
	for _, item := range list {
		cleanPath, _, found := readAutopilotConstitution(item.wsRoot, item.cPath)
		o.applyAutopilotContextMeta(item.tid, cleanPath, found, nil)
	}
}
