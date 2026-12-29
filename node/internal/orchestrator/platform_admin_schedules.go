package orchestrator

import (
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/storage"
)

type schedValidationCtx struct {
	callerScopeID    string
	now              time.Time
	nowMs            int64
	byID             map[string]storage.ScheduleRow
	sameWSByName     map[string]storage.ScheduleRow
	delThreads       map[string]bool
	seenIDs          map[string]bool
	seenNames        map[string]bool
	wsByID, wsByPath map[string]storage.WorkspaceRow
}

func normalizeScheduleNameKey(name string) string {
	return strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(name)), " "))
}

func hasAdminScheduleOps(req AdminApplyPlanRequest) bool {
	return len(req.UpsertSchedules) > 0 || len(req.ToggleSchedules) > 0
}

func (o *Orchestrator) resolveAdminThreadScope(threadID string, wsByID, wsByPath map[string]storage.WorkspaceRow) (string, string, bool) {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return "", "", false
	}
	o.mu.Lock()
	th := o.threads[tid]
	if th == nil {
		o.mu.Unlock()
		return "", "", false
	}
	wsID, wsPath, name := strings.TrimSpace(th.WorkspaceID), th.WorkspacePath, strings.TrimSpace(th.Name)
	if th.Type == "dm" || strings.HasPrefix(tid, "dm-") {
		aid := strings.TrimSpace(th.AgentID)
		if aid == "" {
			aid = strings.TrimPrefix(tid, "dm-")
		}
		if ag := o.agents[aid]; ag != nil {
			if strings.TrimSpace(wsPath) == "" {
				wsPath = ag.WorkspacePath
			}
			if name == "" {
				name = strings.TrimSpace(ag.Name)
			}
		}
	}
	o.mu.Unlock()
	if name == "" {
		name = tid
	}
	scopeID, _, _ := o.workspaceDisplayInfo(wsID, wsPath, wsByID, wsByPath)
	return scopeID, name, true
}

func (o *Orchestrator) listAdminSchedules(callerScopeID string, wsByID, wsByPath map[string]storage.WorkspaceRow, matchesQuery func(...string) bool) []AdminScheduleItem {
	out := make([]AdminScheduleItem, 0)
	if o.store == nil || strings.TrimSpace(callerScopeID) == "" {
		return out
	}
	jobs, err := o.store.ListSchedules()
	if err != nil {
		return out
	}
	for _, job := range jobs {
		if len(out) >= AdminMaxSchedulesList {
			break
		}
		scopeID, threadName, ok := o.resolveAdminThreadScope(job.ThreadID, wsByID, wsByPath)
		if !ok || scopeID == "" || scopeID != callerScopeID ||
			!matchesQuery(job.ID, job.Name, job.ThreadID, threadName, job.Kind, job.CronExpr, job.ProbeType, job.LastStatus) {
			continue
		}
		out = append(out, AdminScheduleItem{
			ID: job.ID, Name: job.Name, ThreadID: job.ThreadID, ThreadName: threadName, WorkspaceID: scopeID,
			Kind: job.Kind, CronExpr: job.CronExpr, RunAtMs: job.RunAtMs, Enabled: job.Enabled,
			NotifyChannels: job.NotifyChannels, ProbeType: job.ProbeType,
			NextRunMs: job.NextRunMs, LastRunMs: job.LastRunMs, LastStatus: job.LastStatus, RunCount: job.RunCount,
		})
	}
	return out
}

func (o *Orchestrator) validateAdminSchedulePlan(
	callerScopeID string, upserts []AdminUpsertScheduleInput, toggles []AdminToggleScheduleInput,
	delAgentIDs, delGroupIDs []string, wsByID, wsByPath map[string]storage.WorkspaceRow,
) (*preparedSchedulePlan, int, string, string) {
	if len(upserts) == 0 && len(toggles) == 0 {
		return nil, 0, "", ""
	}
	if o.store == nil {
		return nil, http.StatusInternalServerError, "invalid_plan", "schedule store unavailable"
	}
	if len(upserts)+len(toggles) > AdminMaxSchedulesPerPlan {
		return nil, http.StatusBadRequest, "blocked_plan_limit", fmt.Sprintf("plan exceeds schedule batch limit (max %d)", AdminMaxSchedulesPerPlan)
	}
	existingJobs, err := o.store.ListSchedules()
	if err != nil {
		return nil, http.StatusInternalServerError, "invalid_plan", "failed to load schedules: " + err.Error()
	}
	now := o.adminNow()
	vctx := &schedValidationCtx{
		callerScopeID: callerScopeID, now: now, nowMs: now.UnixMilli(),
		byID: make(map[string]storage.ScheduleRow, len(existingJobs)), sameWSByName: make(map[string]storage.ScheduleRow),
		delThreads: toStringSet(delGroupIDs), seenIDs: map[string]bool{}, seenNames: map[string]bool{},
		wsByID: wsByID, wsByPath: wsByPath,
	}
	projectedEnabled := make(map[string]bool)
	for _, job := range existingJobs {
		vctx.byID[job.ID] = job
		if sc, _, ok := o.resolveAdminThreadScope(job.ThreadID, wsByID, wsByPath); ok && sc != "" && sc == callerScopeID {
			projectedEnabled[job.ID] = job.Enabled
			if nk := normalizeScheduleNameKey(job.Name); nk != "" {
				if _, dup := vctx.sameWSByName[nk]; !dup {
					vctx.sameWSByName[nk] = job
				}
			}
		}
	}
	for _, aid := range delAgentIDs {
		vctx.delThreads["dm-"+strings.TrimSpace(aid)] = true
	}
	plan := &preparedSchedulePlan{}
	for i, raw := range upserts {
		item, keyID, code, status, detail := o.validateSingleUpsertSchedule(i, raw, vctx)
		if code != 0 {
			return nil, code, status, detail
		}
		projectedEnabled[keyID] = item.Row.Enabled
		plan.Upserts = append(plan.Upserts, item)
	}
	for i, raw := range toggles {
		item, code, status, detail := o.validateSingleToggleSchedule(i, raw, vctx)
		if code != 0 {
			return nil, code, status, detail
		}
		projectedEnabled[item.ID] = item.Enabled
		plan.Toggles = append(plan.Toggles, item)
	}
	activeCount := 0
	for _, en := range projectedEnabled {
		if en {
			activeCount++
		}
	}
	if activeCount > AdminMaxActiveSchedulesPerWS {
		return nil, http.StatusBadRequest, "blocked_plan_limit", fmt.Sprintf("workspace active schedule limit exceeded (%d > max %d)", activeCount, AdminMaxActiveSchedulesPerWS)
	}
	return plan, 0, "", ""
}

func validateScheduleRuleAndProbe(idx int, raw AdminUpsertScheduleInput, nowMs int64) (string, string, int64, string, string) {
	kind, cronExpr, runAtMs := strings.ToLower(strings.TrimSpace(raw.Kind)), strings.TrimSpace(raw.CronExpr), raw.RunAtMs
	switch kind {
	case "cron":
		if err := ValidateMinCronInterval(cronExpr, AdminMinCronInterval); err != nil {
			return "", "", 0, "", fmt.Sprintf("upsertSchedules[%d].cronExpr invalid: %s", idx, err.Error())
		}
		runAtMs = 0
	case "once":
		if runAtMs <= nowMs+AdminMinOnceLeadTime.Milliseconds() {
			return "", "", 0, "", fmt.Sprintf("upsertSchedules[%d].runAtMs must be more than 30s in the future", idx)
		}
		cronExpr = ""
	default:
		return "", "", 0, "", fmt.Sprintf("upsertSchedules[%d].kind %q must be 'cron' or 'once'", idx, raw.Kind)
	}
	probeType, err := normalizeScheduleProbeType(raw.ProbeType)
	if err != nil {
		return "", "", 0, "", fmt.Sprintf("upsertSchedules[%d].probeType invalid: %s", idx, err.Error())
	}
	return kind, cronExpr, runAtMs, probeType, ""
}

func (o *Orchestrator) resolveUpsertExisting(idx int, raw AdminUpsertScheduleInput, name, nameKey string, vctx *schedValidationCtx) (*storage.ScheduleRow, string, int, string, string) {
	if explicitID := strings.TrimSpace(raw.ID); explicitID != "" {
		row, exists := vctx.byID[explicitID]
		if !exists {
			return nil, "", http.StatusBadRequest, "invalid_plan", fmt.Sprintf("upsertSchedules[%d].id %q not found", idx, explicitID)
		}
		if origScope, _, origOK := o.resolveAdminThreadScope(row.ThreadID, vctx.wsByID, vctx.wsByPath); !origOK || origScope == "" || origScope != vctx.callerScopeID {
			return nil, "", http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("upsertSchedules[%d].id %q belongs to another workspace", idx, explicitID)
		}
		if dup, hasDup := vctx.sameWSByName[nameKey]; hasDup && dup.ID != explicitID && !raw.OverwriteExisting {
			return nil, "", http.StatusConflict, "duplicate_schedule_name", fmt.Sprintf("schedule name %q already exists in workspace (id=%s)", name, dup.ID)
		}
		cp := row
		return &cp, "update", 0, "", ""
	}
	if dup, hasDup := vctx.sameWSByName[nameKey]; hasDup {
		if !raw.OverwriteExisting {
			return nil, "", http.StatusConflict, "duplicate_schedule_name", fmt.Sprintf("schedule name %q already exists in workspace (existing id=%s); pass id or overwriteExisting=true to update", name, dup.ID)
		}
		cp := dup
		return &cp, "update", 0, "", ""
	}
	return nil, "create", 0, "", ""
}

func (o *Orchestrator) validateSingleUpsertSchedule(idx int, raw AdminUpsertScheduleInput, vctx *schedValidationCtx) (preparedUpsertSchedule, string, int, string, string) {
	name, prompt, tid := strings.TrimSpace(raw.Name), strings.TrimSpace(raw.Prompt), strings.TrimSpace(raw.ThreadID)
	if name == "" || utf8.RuneCountInString(name) > AdminMaxScheduleNameRunes {
		return preparedUpsertSchedule{}, "", http.StatusBadRequest, "invalid_plan", fmt.Sprintf("upsertSchedules[%d].name is required (1-%d chars)", idx, AdminMaxScheduleNameRunes)
	}
	if prompt == "" || utf8.RuneCountInString(prompt) > AdminMaxSchedulePromptRunes {
		return preparedUpsertSchedule{}, "", http.StatusBadRequest, "invalid_plan", fmt.Sprintf("upsertSchedules[%d].prompt is required (1-%d chars)", idx, AdminMaxSchedulePromptRunes)
	}
	if vctx.delThreads[tid] {
		return preparedUpsertSchedule{}, "", http.StatusBadRequest, "invalid_plan", fmt.Sprintf("upsertSchedules[%d].threadId %q is scheduled for deletion", idx, tid)
	}
	targetScope, threadName, ok := o.resolveAdminThreadScope(tid, vctx.wsByID, vctx.wsByPath)
	if !ok {
		return preparedUpsertSchedule{}, "", http.StatusBadRequest, "invalid_plan", fmt.Sprintf("upsertSchedules[%d].threadId %q not found", idx, tid)
	}
	if targetScope == "" || targetScope != vctx.callerScopeID {
		return preparedUpsertSchedule{}, "", http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("upsertSchedules[%d].threadId %q belongs to another workspace (%s)", idx, tid, targetScope)
	}
	kind, cronExpr, runAtMs, probeType, ruleErr := validateScheduleRuleAndProbe(idx, raw, vctx.nowMs)
	if ruleErr != "" {
		return preparedUpsertSchedule{}, "", http.StatusBadRequest, "invalid_plan", ruleErr
	}
	nameKey := normalizeScheduleNameKey(name)
	if vctx.seenNames[nameKey] {
		return preparedUpsertSchedule{}, "", http.StatusConflict, "duplicate_schedule_name", fmt.Sprintf("upsertSchedules[%d].name %q duplicates another schedule in the same plan", idx, name)
	}
	vctx.seenNames[nameKey] = true
	existing, action, code, status, detail := o.resolveUpsertExisting(idx, raw, name, nameKey, vctx)
	if code != 0 {
		return preparedUpsertSchedule{}, "", code, status, detail
	}
	keyID := fmt.Sprintf("__new_sched_%d", idx)
	if existing != nil {
		if vctx.seenIDs[existing.ID] {
			return preparedUpsertSchedule{}, "", http.StatusBadRequest, "invalid_plan", fmt.Sprintf("upsertSchedules[%d] targets duplicate schedule id %q", idx, existing.ID)
		}
		vctx.seenIDs[existing.ID], keyID = true, existing.ID
	}
	row := buildPreparedScheduleRow(existing, raw, name, tid, prompt, kind, cronExpr, runAtMs, probeType)
	nextMs, err := computeNextRunMs(row, vctx.now)
	if err != nil {
		return preparedUpsertSchedule{}, "", http.StatusBadRequest, "invalid_plan", fmt.Sprintf("upsertSchedules[%d] schedule rule invalid: %s", idx, err.Error())
	}
	row.NextRunMs = nextMs
	return preparedUpsertSchedule{
		Row: row,
		Preview: AdminPlanUpsertSchedulePreview{
			ID: row.ID, Action: action, Name: name, ThreadID: tid, ThreadName: threadName, WorkspaceID: vctx.callerScopeID,
			Kind: kind, CronExpr: cronExpr, RunAtMs: runAtMs, Enabled: row.Enabled, NotifyChannels: row.NotifyChannels, ProbeType: probeType,
		},
	}, keyID, 0, "", ""
}

func buildPreparedScheduleRow(existing *storage.ScheduleRow, raw AdminUpsertScheduleInput, name, tid, prompt, kind, cronExpr string, runAtMs int64, probeType string) storage.ScheduleRow {
	enabled, notifyChannels := true, true
	if existing != nil {
		enabled, notifyChannels = existing.Enabled, existing.NotifyChannels
	}
	if raw.Enabled != nil {
		enabled = *raw.Enabled
	}
	if raw.NotifyChannels != nil {
		notifyChannels = *raw.NotifyChannels
	}
	row := storage.ScheduleRow{
		Name: name, ThreadID: tid, Prompt: prompt, Kind: kind, CronExpr: cronExpr, RunAtMs: runAtMs,
		Enabled: enabled, FallbackEngine: true, NotifyChannels: notifyChannels, ProbeType: probeType, ProbeConfigJSON: "{}",
	}
	if existing != nil {
		row.ID, row.FallbackEngine = existing.ID, existing.FallbackEngine
		if strings.TrimSpace(existing.ProbeConfigJSON) != "" {
			row.ProbeConfigJSON = existing.ProbeConfigJSON
		}
		row.LastCheckedAt, row.LastProbeFingerprint = existing.LastCheckedAt, existing.LastProbeFingerprint
		row.LastRunMs, row.LastStatus, row.LastSummary, row.RunCount, row.CreatedAt = existing.LastRunMs, existing.LastStatus, existing.LastSummary, existing.RunCount, existing.CreatedAt
	}
	return row
}

func (o *Orchestrator) validateSingleToggleSchedule(idx int, raw AdminToggleScheduleInput, vctx *schedValidationCtx) (preparedToggleSchedule, int, string, string) {
	sid := strings.TrimSpace(raw.ScheduleID)
	if sid == "" || vctx.seenIDs[sid] {
		return preparedToggleSchedule{}, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("toggleSchedules[%d].scheduleId %q is empty or duplicated in plan", idx, sid)
	}
	row, exists := vctx.byID[sid]
	if !exists {
		return preparedToggleSchedule{}, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("toggleSchedules[%d].scheduleId %q not found", idx, sid)
	}
	origScope, threadName, ok := o.resolveAdminThreadScope(row.ThreadID, vctx.wsByID, vctx.wsByPath)
	if !ok || origScope == "" || origScope != vctx.callerScopeID {
		return preparedToggleSchedule{}, http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("toggleSchedules[%d].scheduleId %q belongs to another workspace", idx, sid)
	}
	if raw.Enabled {
		if row.Kind == "cron" {
			if err := ValidateMinCronInterval(row.CronExpr, AdminMinCronInterval); err != nil {
				return preparedToggleSchedule{}, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("toggleSchedules[%d] cannot enable cron violating min interval: %s", idx, err.Error())
			}
		} else if row.Kind == "once" && row.RunAtMs <= vctx.nowMs+AdminMinOnceLeadTime.Milliseconds() {
			return preparedToggleSchedule{}, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("toggleSchedules[%d] cannot enable expired one-shot schedule", idx)
		}
	}
	vctx.seenIDs[sid] = true
	return preparedToggleSchedule{
		ID: sid, Enabled: raw.Enabled,
		Preview: AdminPlanToggleSchedulePreview{ScheduleID: sid, Name: row.Name, ThreadID: row.ThreadID, ThreadName: threadName, WorkspaceID: vctx.callerScopeID, Enabled: raw.Enabled},
	}, 0, "", ""
}

func (o *Orchestrator) executeAdminSchedules(plan *preparedSchedulePlan) ([]AdminScheduleActionRef, []AdminScheduleActionRef, []string) {
	if !plan.hasOps() || o.store == nil {
		return nil, nil, nil
	}
	now := o.adminNow()
	var upserted, toggled []AdminScheduleActionRef
	var errs []string
	for _, u := range plan.Upserts {
		row := u.Row
		if strings.TrimSpace(row.ID) == "" {
			row.ID = fmt.Sprintf("sch_%d_%d", now.UnixNano(), o.seq.Add(1))
		}
		if nextMs, err := computeNextRunMs(row, now); err != nil {
			errs = append(errs, fmt.Sprintf("保存定时任务「%s」失败：%s", row.Name, err.Error()))
		} else {
			row.NextRunMs = nextMs
			if err := o.store.UpsertSchedule(row); err != nil {
				errs = append(errs, fmt.Sprintf("保存定时任务「%s」失败：%s", row.Name, err.Error()))
			} else {
				upserted = append(upserted, AdminScheduleActionRef{ID: row.ID, Name: row.Name, ThreadID: row.ThreadID, Kind: row.Kind, Enabled: row.Enabled, NextRunMs: row.NextRunMs})
			}
		}
	}
	for _, t := range plan.Toggles {
		job, err := o.store.GetSchedule(t.ID)
		if err != nil || job == nil {
			errs = append(errs, fmt.Sprintf("切换定时任务「%s」失败：任务不存在", t.Preview.Name))
			continue
		}
		job.Enabled, job.NextRunMs = t.Enabled, 0
		if t.Enabled {
			nextMs, err := computeNextRunMs(*job, now)
			if err != nil {
				errs = append(errs, fmt.Sprintf("启用定时任务「%s」失败：%s", job.Name, err.Error()))
				continue
			}
			job.NextRunMs = nextMs
		}
		if err := o.store.UpsertSchedule(*job); err != nil {
			errs = append(errs, fmt.Sprintf("切换定时任务「%s」失败：%s", job.Name, err.Error()))
		} else {
			toggled = append(toggled, AdminScheduleActionRef{ID: job.ID, Name: job.Name, ThreadID: job.ThreadID, Kind: job.Kind, Enabled: job.Enabled, NextRunMs: job.NextRunMs})
		}
	}
	if len(upserted) > 0 || len(toggled) > 0 {
		o.broadcastSchedulesState()
	}
	return upserted, toggled, errs
}

func mergeAdminScheduleAuditSummary(dst map[string]any, upserted, toggled []AdminScheduleActionRef) {
	if dst == nil || (len(upserted) == 0 && len(toggled) == 0) {
		return
	}
	ids := make([]string, 0, len(upserted)+len(toggled))
	for _, s := range append(append([]AdminScheduleActionRef(nil), upserted...), toggled...) {
		ids = append(ids, s.ID)
	}
	dst["upsertedScheduleCount"], dst["toggledScheduleCount"], dst["scheduleIds"] = len(upserted), len(toggled), ids
}
