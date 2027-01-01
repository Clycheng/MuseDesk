package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

type scheduleStateItem struct {
	storage.ScheduleRow
	WorkspaceID string `json:"workspaceId,omitempty"`
}

func (o *Orchestrator) toScheduleStateItem(job storage.ScheduleRow) scheduleStateItem {
	wsID := o.resolveThreadWorkspaceID(job.ThreadID)
	if strings.HasPrefix(wsID, "path:") {
		if normalizeWorkspaceCompare(strings.TrimPrefix(wsID, "path:")) == normalizeWorkspaceCompare(o.defaultWorkspace) {
			wsID = storage.GeneralWorkspaceID
		} else {
			wsID = ""
		}
	}
	return scheduleStateItem{ScheduleRow: job, WorkspaceID: wsID}
}

func (o *Orchestrator) sendScheduleActionErr(msg string) {
	o.sendEnv("schedules.action.result", "", "", map[string]any{"ok": false, "error": msg})
}

func (o *Orchestrator) broadcastSchedulesState() {
	if o.store == nil {
		return
	}
	jobs, err := o.store.ListSchedules()
	if err != nil {
		jobs = []storage.ScheduleRow{}
	}
	items := make([]scheduleStateItem, 0, len(jobs))
	for _, j := range jobs {
		items = append(items, o.toScheduleStateItem(j))
	}
	o.sendEnv("schedules.state", "", "", map[string]any{"schedules": items})
}

func (o *Orchestrator) handleSchedulesList() {
	o.broadcastSchedulesState()
}

func bodyTrimString(body map[string]any, key string) string {
	s, _ := body[key].(string)
	return strings.TrimSpace(s)
}

func bodyBoolDefault(body map[string]any, key string, def bool) bool {
	if b, ok := body[key].(bool); ok {
		return b
	}
	return def
}

func parseScheduleUpsertBody(body map[string]any) (storage.ScheduleRow, string) {
	kind := bodyTrimString(body, "kind")
	if kind != "once" {
		kind = "cron"
	}
	var runAtMs int64
	if f, ok := body["runAtMs"].(float64); ok {
		runAtMs = int64(f)
	}
	rawProbeType, _ := body["probeType"].(string)
	probeType, pErr := normalizeScheduleProbeType(rawProbeType)
	if pErr != nil {
		return storage.ScheduleRow{}, pErr.Error()
	}
	probeConfigJSON, _ := body["probeConfigJson"].(string)
	if strings.TrimSpace(probeConfigJSON) == "" {
		probeConfigJSON = "{}"
	}
	row := storage.ScheduleRow{
		ID:              bodyTrimString(body, "id"),
		Name:            bodyTrimString(body, "name"),
		ThreadID:        bodyTrimString(body, "threadId"),
		Prompt:          bodyTrimString(body, "prompt"),
		Kind:            kind,
		CronExpr:        bodyTrimString(body, "cronExpr"),
		RunAtMs:         runAtMs,
		Enabled:         bodyBoolDefault(body, "enabled", true),
		FallbackEngine:  bodyBoolDefault(body, "fallbackEngine", true),
		NotifyChannels:  bodyBoolDefault(body, "notifyChannels", true),
		ProbeType:       probeType,
		ProbeConfigJSON: probeConfigJSON,
	}
	if row.Name == "" || row.ThreadID == "" || row.Prompt == "" {
		return storage.ScheduleRow{}, "请填写任务名称、执行对象与指令内容"
	}
	return row, ""
}

func copyScheduleHistory(dst *storage.ScheduleRow, src *storage.ScheduleRow) {
	if src == nil {
		return
	}
	dst.LastCheckedAt = src.LastCheckedAt
	dst.LastProbeFingerprint = src.LastProbeFingerprint
	dst.LastRunMs = src.LastRunMs
	dst.LastStatus = src.LastStatus
	dst.LastSummary = src.LastSummary
	dst.RunCount = src.RunCount
	dst.CreatedAt = src.CreatedAt
}

func (o *Orchestrator) handleScheduleUpsert(body map[string]any) {
	if o.store == nil {
		return
	}
	row, errMsg := parseScheduleUpsertBody(body)
	if errMsg != "" {
		o.sendScheduleActionErr(errMsg)
		return
	}
	if o.getThread(row.ThreadID) == nil {
		o.sendScheduleActionErr("所选 Agent 或群聊不存在")
		return
	}

	if row.ID != "" {
		existing, _ := o.store.GetSchedule(row.ID)
		copyScheduleHistory(&row, existing)
	} else {
		row.ID = fmt.Sprintf("sch_%d", time.Now().UnixNano())
	}

	if row.Kind == "cron" && row.Enabled {
		if err := ValidateMinCronInterval(row.CronExpr, 5*time.Minute); err != nil {
			o.sendScheduleActionErr("定时规则触发过密（最小间隔需 >= 5 分钟），请调整 cron 表达式")
			return
		}
	}

	nextMs, err := computeNextRunMs(row, time.Now())
	if err != nil {
		o.sendScheduleActionErr("定时规则无效：" + err.Error())
		return
	}
	row.NextRunMs = nextMs

	if err := o.store.UpsertSchedule(row); err != nil {
		o.sendScheduleActionErr(err.Error())
		return
	}
	o.sendEnv("schedules.action.result", "", "", map[string]any{"ok": true, "schedule": o.toScheduleStateItem(row)})
	o.broadcastSchedulesState()
}

func (o *Orchestrator) handleScheduleToggle(id string, enabled bool) {
	if o.store == nil || strings.TrimSpace(id) == "" {
		return
	}
	job, err := o.store.GetSchedule(strings.TrimSpace(id))
	if err != nil || job == nil {
		return
	}
	if enabled && job.Kind == "cron" {
		if err := ValidateMinCronInterval(job.CronExpr, 5*time.Minute); err != nil {
			o.sendScheduleActionErr("定时规则触发过密（最小间隔需 >= 5 分钟），请调整 cron 表达式")
			return
		}
	}
	job.Enabled = enabled
	if enabled {
		if nextMs, err := computeNextRunMs(*job, time.Now()); err == nil {
			job.NextRunMs = nextMs
		}
	} else {
		job.NextRunMs = 0
	}
	_ = o.store.UpsertSchedule(*job)
	o.broadcastSchedulesState()
}

func (o *Orchestrator) handleScheduleDelete(id string) {
	if o.store == nil || strings.TrimSpace(id) == "" {
		return
	}
	_ = o.store.DeleteSchedule(strings.TrimSpace(id))
	o.broadcastSchedulesState()
}

func (o *Orchestrator) handleScheduleRunNow(ctx context.Context, id string) {
	id = strings.TrimSpace(id)
	if id == "" || o.store == nil {
		return
	}
	if job, err := o.store.GetSchedule(id); err != nil || job == nil {
		return
	} else if strings.EqualFold(strings.TrimSpace(job.LastStatus), "running") || !o.tryClaimScheduleRun(id) {
		o.sendScheduleActionErr("该任务正在执行中，请勿重复试跑")
		return
	}
	go o.executeScheduleJobClaimed(ctx, id, true)
}
