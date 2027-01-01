package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	evoPatrolDiskReclaimThreshold int64 = 512 << 20
	evoPatrolTaskStallDuration          = 30 * time.Minute
	evoPatrolMaxStalledPerScan          = 3
)

func (o *Orchestrator) sampleEvolutionNProc() procguard.NProcSnapshot {
	if o != nil && o.evoHealth.nprocFn != nil {
		return o.evoHealth.nprocFn()
	}
	return procguard.SampleNProc()
}

func (o *Orchestrator) sampleEvolutionMaintStatus(ctx context.Context) (protocol.MaintenanceReport, bool) {
	if o == nil {
		return protocol.MaintenanceReport{}, false
	}
	if o.evoHealth.maintStatusFn != nil {
		rep, err := o.evoHealth.maintStatusFn(ctx)
		return rep, err == nil
	}
	o.mu.Lock()
	m := o.maint
	o.mu.Unlock()
	if m == nil {
		return protocol.MaintenanceReport{}, false
	}
	rep, err := m.Status(ctx)
	return rep, err == nil
}

// collectDeterministicPatrolSignals performs a strictly 0-Token, read-only local health scan.
func (o *Orchestrator) collectDeterministicPatrolSignals(ctx context.Context, wsID string, now time.Time) []storage.EvolutionDefectRow {
	nowMs := now.UnixMilli()
	var signals []storage.EvolutionDefectRow

	// Signal 1: RLIMIT_NPROC utilization > warn threshold (default 80%).
	if snap := o.sampleEvolutionNProc(); snap.Supported && snap.Exceeds(procguard.EffectiveNProcWarnRatio()) {
		signals = append(signals, storage.EvolutionDefectRow{
			WorkspaceID: wsID, SignalType: "nproc_high", Severity: "critical", Fingerprint: "nproc:high",
			Title:      fmt.Sprintf("本机进程水位偏高（%.0f%%）", snap.Ratio*100),
			Evidence:   fmt.Sprintf("current=%d/%d (%.0f%% > %.0f%%)", snap.Current, snap.Limit, snap.Ratio*100, procguard.EffectiveNProcWarnRatio()*100),
			LastSeenAt: nowMs,
		})
	}

	// Signal 2: Engine sliding-window error rate > 40% (min 3 samples) or cooling down.
	recentSince := now.Add(-evoEngineWindow).UnixMilli()
	for _, eid := range []protocol.EngineID{protocol.EngineAntigravity, protocol.EngineClaude, protocol.EngineCodex} {
		cooling, _, reason := o.isEngineEvolutionCoolingDown(eid)
		degraded := cooling
		evidence := reason
		if !degraded && o.store != nil {
			if win, err := o.store.QueryRecentEngineWindow(string(eid), recentSince); err == nil && win.Total >= evoEngineMinSamples {
				rate := float64(win.Failures) / float64(win.Total)
				if rate > evoEngineErrorRateThreshold {
					degraded = true
					evidence = fmt.Sprintf("近15分钟异常率 %.0f%%（%d/%d，429:%d 超时:%d）", rate*100, win.Failures, win.Total, win.RateLimits, win.Timeouts)
				}
			}
		}
		if degraded {
			signals = append(signals, storage.EvolutionDefectRow{
				WorkspaceID: wsID, SignalType: "engine_degraded", Severity: "warn", Fingerprint: "engine:" + string(eid),
				Title:      fmt.Sprintf("%s 引擎异常波动", engineDisplayCN(string(eid))),
				Evidence:   firstNonEmpty(evidence, "引擎进入冷却降权状态"),
				LastSeenAt: nowMs,
			})
		}
	}

	// Signal 3: Stalled or blocked workspace task runs (> 30m without progress).
	if o.store != nil {
		if stalled, err := o.store.ListStalledTaskRuns(wsID, now.Add(-evoPatrolTaskStallDuration).UnixMilli()); err == nil {
			for i, tr := range stalled {
				if i >= evoPatrolMaxStalledPerScan {
					break
				}
				title := firstNonEmpty(normalizeEvolutionField(tr.Title, 48), tr.ID)
				signals = append(signals, storage.EvolutionDefectRow{
					WorkspaceID: wsID, SignalType: "task_stalled", Severity: "warn", Fingerprint: "task:" + tr.ID,
					Title:      fmt.Sprintf("任务「%s」停滞或阻塞", title),
					Evidence:   fmt.Sprintf("taskId=%s status=%s stage=%s bounces=%d", tr.ID, tr.Status, tr.Stage, tr.QABounces),
					LastSeenAt: nowMs,
				})
			}
		}
	}

	// Signal 4: Disk low-space alert or WAL/log reclaimable >= 512 MiB.
	if rep, ok := o.sampleEvolutionMaintStatus(ctx); ok && (rep.Disk.LowDiskAlert || rep.TotalReclaimableBytes >= evoPatrolDiskReclaimThreshold) {
		var parts []string
		if rep.Disk.LowDiskAlert {
			parts = append(parts, fmt.Sprintf("磁盘剩余 %.1f%%", rep.Disk.FreePercent))
		}
		if rep.TotalReclaimableBytes >= evoPatrolDiskReclaimThreshold {
			parts = append(parts, fmt.Sprintf("日志/WAL 可回收 %.0f MiB", float64(rep.TotalReclaimableBytes)/(1024*1024)))
		}
		signals = append(signals, storage.EvolutionDefectRow{
			WorkspaceID: wsID, SignalType: "disk_wal_warn", Severity: "warn", Fingerprint: "disk:wal_warn",
			Title:      "本机磁盘或日志/WAL 水位预警",
			Evidence:   strings.Join(parts, "；"),
			LastSeenAt: nowMs,
		})
	}
	return signals
}

// runDeterministicPatrol executes Stage 3A (strictly 0-Token) and persists deduplicated L1 defects.
func (o *Orchestrator) runDeterministicPatrol(ctx context.Context, rawWorkspaceID string) (int, int, error) {
	if o == nil || o.store == nil {
		return 0, 0, fmt.Errorf("store unavailable")
	}
	wsID := resolveEvolutionWS(rawWorkspaceID)
	now := o.evoHealth.now()
	signals := o.collectDeterministicPatrolSignals(ctx, wsID, now)
	newCount, updatedCount := 0, 0
	for _, sig := range signals {
		created, err := o.store.UpsertEvolutionDefect(sig)
		if err != nil {
			return newCount, updatedCount, err
		}
		if created {
			newCount++
		} else {
			updatedCount++
		}
	}
	_ = o.store.TouchEvolutionPatrolTime(wsID, now.UnixMilli())
	return newCount, updatedCount, nil
}
