package orchestrator

import (
	"context"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

// CronSpec represents a validated standard 5-field cron expression:
// minute (0-59), hour (0-23), day-of-month (1-31), month (1-12), day-of-week (0-6, 0=Sun).
type CronSpec struct {
	Minutes [60]bool
	Hours   [24]bool
	DOM     [32]bool
	Months  [13]bool
	DOW     [7]bool
	DOMWild bool
	DOWWild bool
}

func parseCronField(field string, minVal, maxVal int, allowSevenAsZero bool) ([]int, bool, error) {
	field = strings.TrimSpace(field)
	if field == "" {
		return nil, false, fmt.Errorf("empty cron field")
	}
	isWild := field == "*"
	seen := map[int]bool{}
	var out []int
	addVal := func(v int) error {
		if allowSevenAsZero && v == 7 {
			v = 0
		}
		if v < minVal || v > maxVal {
			return fmt.Errorf("value %d out of range [%d..%d]", v, minVal, maxVal)
		}
		if !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
		return nil
	}

	for _, part := range strings.Split(field, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			return nil, false, fmt.Errorf("empty list entry in %q", field)
		}
		step := 1
		rangePart := part
		if idx := strings.Index(part, "/"); idx >= 0 {
			rangePart = part[:idx]
			stepStr := part[idx+1:]
			st, err := strconv.Atoi(stepStr)
			if err != nil || st <= 0 {
				return nil, false, fmt.Errorf("invalid step %q", stepStr)
			}
			step = st
		}

		if rangePart == "*" {
			for v := minVal; v <= maxVal; v += step {
				if err := addVal(v); err != nil {
					return nil, false, err
				}
			}
			continue
		}

		if idx := strings.Index(rangePart, "-"); idx >= 0 {
			lo, err1 := strconv.Atoi(rangePart[:idx])
			hi, err2 := strconv.Atoi(rangePart[idx+1:])
			if err1 != nil || err2 != nil {
				return nil, false, fmt.Errorf("invalid range %q", rangePart)
			}
			if allowSevenAsZero && hi == 7 && lo <= 6 {
				for v := lo; v <= 6; v += step {
					if err := addVal(v); err != nil {
						return nil, false, err
					}
				}
				if (7-lo)%step == 0 {
					_ = addVal(0)
				}
				continue
			}
			if lo > hi {
				return nil, false, fmt.Errorf("range start %d > end %d", lo, hi)
			}
			for v := lo; v <= hi; v += step {
				if err := addVal(v); err != nil {
					return nil, false, err
				}
			}
			continue
		}

		v, err := strconv.Atoi(rangePart)
		if err != nil {
			return nil, false, fmt.Errorf("invalid number %q", rangePart)
		}
		if err := addVal(v); err != nil {
			return nil, false, err
		}
	}

	if len(out) == 0 {
		return nil, false, fmt.Errorf("no values matched in %q", field)
	}
	return out, isWild, nil
}

// ParseCron parses a standard 5-field cron expression.
func ParseCron(expr string) (*CronSpec, error) {
	fields := strings.Fields(strings.TrimSpace(expr))
	if len(fields) != 5 {
		return nil, fmt.Errorf("cron expression must have 5 fields (min hour day month weekday), got %d", len(fields))
	}
	mins, _, err := parseCronField(fields[0], 0, 59, false)
	if err != nil {
		return nil, fmt.Errorf("minute field: %w", err)
	}
	hours, _, err := parseCronField(fields[1], 0, 23, false)
	if err != nil {
		return nil, fmt.Errorf("hour field: %w", err)
	}
	doms, domWild, err := parseCronField(fields[2], 1, 31, false)
	if err != nil {
		return nil, fmt.Errorf("day-of-month field: %w", err)
	}
	months, _, err := parseCronField(fields[3], 1, 12, false)
	if err != nil {
		return nil, fmt.Errorf("month field: %w", err)
	}
	dows, dowWild, err := parseCronField(fields[4], 0, 6, true)
	if err != nil {
		return nil, fmt.Errorf("weekday field: %w", err)
	}

	spec := &CronSpec{DOMWild: domWild, DOWWild: dowWild}
	for _, v := range mins {
		spec.Minutes[v] = true
	}
	for _, v := range hours {
		spec.Hours[v] = true
	}
	for _, v := range doms {
		spec.DOM[v] = true
	}
	for _, v := range months {
		spec.Months[v] = true
	}
	for _, v := range dows {
		spec.DOW[v] = true
	}
	return spec, nil
}

// Next returns the earliest timestamp strictly after `from` that matches the cron schedule.
func (c *CronSpec) Next(from time.Time) (time.Time, error) {
	// Advance to the next whole minute boundary in the same timezone
	t := from.Truncate(time.Minute).Add(time.Minute)
	limit := from.AddDate(4, 0, 0)

	for t.Before(limit) {
		if !c.Months[int(t.Month())] {
			t = time.Date(t.Year(), t.Month()+1, 1, 0, 0, 0, 0, t.Location())
			continue
		}
		domMatch := c.DOM[t.Day()]
		dowMatch := c.DOW[int(t.Weekday())]
		var dayOK bool
		switch {
		case c.DOMWild && c.DOWWild:
			dayOK = true
		case c.DOMWild:
			dayOK = dowMatch
		case c.DOWWild:
			dayOK = domMatch
		default:
			dayOK = domMatch || dowMatch
		}
		if !dayOK {
			t = time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, t.Location())
			continue
		}
		if !c.Hours[t.Hour()] {
			t = time.Date(t.Year(), t.Month(), t.Day(), t.Hour()+1, 0, 0, 0, t.Location())
			continue
		}
		if !c.Minutes[t.Minute()] {
			t = t.Add(time.Minute)
			continue
		}
		return t, nil
	}
	return time.Time{}, fmt.Errorf("no matching schedule time within 4 years")
}

// ValidateMinCronInterval verifies 12 consecutive cron trigger gaps are all >= minGap.
func ValidateMinCronInterval(expr string, minGap time.Duration) error {
	spec, err := ParseCron(expr)
	if err != nil || minGap <= 0 {
		return err
	}
	prev, err := spec.Next(time.Now().UTC())
	if err != nil {
		return err
	}
	for i := 1; i < 12; i++ {
		next, err := spec.Next(prev)
		if err != nil {
			return err
		}
		if gap := next.Sub(prev); gap < minGap {
			return fmt.Errorf("cron trigger interval %s is below minimum allowed %s", gap, minGap)
		}
		prev = next
	}
	return nil
}

func computeNextRunMs(job storage.ScheduleRow, now time.Time) (int64, error) {
	if !job.Enabled {
		return 0, nil
	}
	if job.Kind == "once" {
		if job.RunAtMs <= 0 {
			return 0, fmt.Errorf("one-shot schedule requires a target run time")
		}
		return job.RunAtMs, nil
	}
	spec, err := ParseCron(job.CronExpr)
	if err != nil {
		return 0, err
	}
	next, err := spec.Next(now)
	if err != nil {
		return 0, err
	}
	return next.UnixMilli(), nil
}

// StartScheduler runs a lightweight local background ticker that triggers due scheduled tasks.
func (o *Orchestrator) StartScheduler(ctx context.Context) {
	if o.store == nil {
		return
	}
	// Normalize next_run_ms on startup and clear any stale "running" status left over from a restart
	now := time.Now()
	if jobs, err := o.store.ListSchedules(); err == nil {
		for _, j := range jobs {
			changed := false
			if j.LastStatus == "running" {
				j.LastStatus = "error"
				if j.LastSummary == "" {
					j.LastSummary = "节点重启导致上次执行中断"
				}
				changed = true
			}
			if j.Enabled && j.Kind == "cron" && (j.NextRunMs <= 0 || j.NextRunMs < now.UnixMilli()) {
				if nextMs, err := computeNextRunMs(j, now); err == nil {
					j.NextRunMs = nextMs
					changed = true
				}
			}
			if changed {
				_ = o.store.UpsertSchedule(j)
			}
		}
	}

	o.startAutonomousWatchdog(ctx)

	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case nowTick := <-ticker.C:
				o.checkDueSchedules(ctx, nowTick)
			}
		}
	}()
}

func (o *Orchestrator) checkDueSchedules(ctx context.Context, now time.Time) {
	if o.store == nil {
		return
	}
	jobs, err := o.store.ListSchedules()
	if err != nil {
		return
	}
	nowMs := now.UnixMilli()
	for _, job := range jobs {
		if !job.Enabled || job.NextRunMs <= 0 || job.NextRunMs > nowMs {
			continue
		}
		// Immediately advance next_run_ms before launching so we never double-fire on the next tick
		if job.Kind == "once" {
			job.Enabled = false
			job.NextRunMs = 0
		} else if nextMs, err := computeNextRunMs(job, now); err == nil {
			job.NextRunMs = nextMs
		}
		_ = o.store.UpsertSchedule(job)
		go o.executeScheduleJob(ctx, job.ID, false)
	}
}

func (o *Orchestrator) maybeFallbackEngineForQuota(threadID string) string {
	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil || th.Type != "dm" || th.AgentID == "" {
		o.mu.Unlock()
		return ""
	}
	a := o.agents[th.AgentID]
	if a == nil {
		o.mu.Unlock()
		return ""
	}
	curEng := a.Engine
	curQuota := o.lastQuotas[curEng]
	depleted := false
	if curQuota != nil {
		for _, b := range curQuota.Buckets {
			if b.UsedPercent >= 99 {
				depleted = true
				break
			}
		}
	}
	if !depleted {
		o.mu.Unlock()
		return ""
	}
	var candidate protocol.EngineID
	for _, eid := range []protocol.EngineID{protocol.EngineAntigravity, protocol.EngineClaude, protocol.EngineCodex} {
		if eid == curEng {
			continue
		}
		q := o.lastQuotas[eid]
		if q == nil || !q.LoggedIn {
			continue
		}
		ok := true
		for _, b := range q.Buckets {
			if b.UsedPercent >= 95 {
				ok = false
				break
			}
		}
		if ok {
			candidate = eid
			break
		}
	}
	agentID := a.ID
	o.mu.Unlock()

	if candidate == "" {
		return ""
	}
	if err := o.SwitchAgentEngine(agentID, candidate); err != nil {
		return ""
	}
	return fmt.Sprintf("（原引擎 %s 额度已满，已自动切换至 %s 执行）", engineDisplayCN(string(curEng)), engineDisplayCN(string(candidate)))
}

func (o *Orchestrator) tryClaimScheduleRun(scheduleID string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.runningSchedules == nil {
		o.runningSchedules = map[string]bool{}
	}
	if o.runningSchedules[scheduleID] {
		return false
	}
	o.runningSchedules[scheduleID] = true
	return true
}

func (o *Orchestrator) executeScheduleJob(ctx context.Context, scheduleID string, manual bool) {
	if o.store == nil || scheduleID == "" || !o.tryClaimScheduleRun(scheduleID) {
		return
	}
	o.executeScheduleJobClaimed(ctx, scheduleID, manual)
}

func (o *Orchestrator) latestScheduleReply(threadID string, beforeLen int) string {
	o.mu.Lock()
	defer o.mu.Unlock()
	th, ok := o.threads[threadID]
	if !ok || len(th.Messages) <= beforeLen {
		return ""
	}
	for i := len(th.Messages) - 1; i >= beforeLen; i-- {
		m := th.Messages[i]
		if m.From != "user" && m.From != "system" && strings.TrimSpace(m.Text) != "" {
			return strings.TrimSpace(m.Text)
		}
	}
	return ""
}

func (o *Orchestrator) executeScheduleJobClaimed(ctx context.Context, scheduleID string, manual bool) {
	defer func() { o.mu.Lock(); delete(o.runningSchedules, scheduleID); o.mu.Unlock() }()

	job, err := o.store.GetSchedule(scheduleID)
	if err != nil || job == nil {
		return
	}
	if o.getThread(job.ThreadID) == nil {
		job.LastRunMs = time.Now().UnixMilli()
		job.LastStatus = "error"
		job.LastSummary = "目标 Agent 或群聊已不存在"
		_ = o.store.UpsertSchedule(*job)
		o.broadcastSchedulesState()
		return
	}

	shouldWake, probeSummary := o.runConditionalScheduleProbe(ctx, job, manual)
	if !shouldWake {
		return
	}

	job.LastRunMs = time.Now().UnixMilli()
	job.LastStatus = "running"
	_ = o.store.UpsertSchedule(*job)
	o.broadcastSchedulesState()

	fallbackNote := ""
	if job.FallbackEngine {
		fallbackNote = o.maybeFallbackEngineForQuota(job.ThreadID)
	}

	// Capture thread message count before dispatching so we can extract the fresh reply for summary & IM push
	o.mu.Lock()
	beforeLen := 0
	if th, ok := o.threads[job.ThreadID]; ok {
		beforeLen = len(th.Messages)
	}
	o.mu.Unlock()

	triggerLabel := "定时任务"
	if manual {
		triggerLabel = "定时任务 · 手动试跑"
	}
	fullPrompt := fmt.Sprintf("[%s：%s]%s\n%s", triggerLabel, job.Name, fallbackNote, job.Prompt)
	if probeSummary != "" {
		fullPrompt = fmt.Sprintf("[%s：%s · 条件守夜触发]%s\n%s\n\n%s", triggerLabel, job.Name, fallbackNote, probeSummary, job.Prompt)
	}

	runCtx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	if strings.TrimSpace(job.ProbeType) != ProbeTypeNone {
		o.dispatchSystemScheduleTurn(runCtx, job.ThreadID, fullPrompt)
	} else {
		o.HandleUserMessageWithOptions(runCtx, job.ThreadID, fullPrompt, SendOptions{})
	}

	latestReply := o.latestScheduleReply(job.ThreadID, beforeLen)

	// Re-fetch in case user edited schedule while it was running
	if fresh, ferr := o.store.GetSchedule(scheduleID); ferr == nil && fresh != nil {
		job = fresh
	}
	job.LastRunMs = time.Now().UnixMilli()
	job.RunCount++
	if latestReply != "" {
		job.LastStatus = "ok"
		job.LastSummary = truncateRunes(strings.Join(strings.Fields(latestReply), " "), 160)
	} else {
		job.LastStatus = "error"
		job.LastSummary = "本次执行未返回内容（可能被中断或引擎异常）"
	}
	if err := o.store.UpsertSchedule(*job); err != nil {
		slog.Warn("save schedule result failed", "id", job.ID, "err", err)
	}
	o.broadcastSchedulesState()

	if job.NotifyChannels && o.channelBridge != nil && latestReply != "" {
		title := fmt.Sprintf("⏰ 定时任务完成 · %s", job.Name)
		o.channelBridge.NotifyScheduledResult(title, latestReply)
	}
}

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

func (o *Orchestrator) handleScheduleUpsert(body map[string]any) {
	if o.store == nil {
		return
	}
	id, _ := body["id"].(string)
	id = strings.TrimSpace(id)
	name, _ := body["name"].(string)
	name = strings.TrimSpace(name)
	threadID, _ := body["threadId"].(string)
	threadID = strings.TrimSpace(threadID)
	prompt, _ := body["prompt"].(string)
	prompt = strings.TrimSpace(prompt)
	kind, _ := body["kind"].(string)
	if kind != "once" {
		kind = "cron"
	}
	cronExpr, _ := body["cronExpr"].(string)
	cronExpr = strings.TrimSpace(cronExpr)
	var runAtMs int64
	if f, ok := body["runAtMs"].(float64); ok {
		runAtMs = int64(f)
	}
	enabled := true
	if b, ok := body["enabled"].(bool); ok {
		enabled = b
	}
	fallbackEngine := true
	if b, ok := body["fallbackEngine"].(bool); ok {
		fallbackEngine = b
	}
	notifyChannels := true
	if b, ok := body["notifyChannels"].(bool); ok {
		notifyChannels = b
	}
	rawProbeType, _ := body["probeType"].(string)
	probeType, pErr := normalizeScheduleProbeType(rawProbeType)
	if pErr != nil {
		o.sendEnv("schedules.action.result", "", "", map[string]any{"ok": false, "error": pErr.Error()})
		return
	}
	probeConfigJSON, _ := body["probeConfigJson"].(string)
	if strings.TrimSpace(probeConfigJSON) == "" {
		probeConfigJSON = "{}"
	}

	if name == "" || threadID == "" || prompt == "" {
		o.sendEnv("schedules.action.result", "", "", map[string]any{
			"ok":    false,
			"error": "请填写任务名称、执行对象与指令内容",
		})
		return
	}
	if o.getThread(threadID) == nil {
		o.sendEnv("schedules.action.result", "", "", map[string]any{
			"ok":    false,
			"error": "所选 Agent 或群聊不存在",
		})
		return
	}

	var existing *storage.ScheduleRow
	if id != "" {
		existing, _ = o.store.GetSchedule(id)
	} else {
		id = fmt.Sprintf("sch_%d", time.Now().UnixNano())
	}

	row := storage.ScheduleRow{
		ID:              id,
		Name:            name,
		ThreadID:        threadID,
		Prompt:          prompt,
		Kind:            kind,
		CronExpr:        cronExpr,
		RunAtMs:         runAtMs,
		Enabled:         enabled,
		FallbackEngine:  fallbackEngine,
		NotifyChannels:  notifyChannels,
		ProbeType:       probeType,
		ProbeConfigJSON: probeConfigJSON,
	}
	if existing != nil {
		row.LastCheckedAt = existing.LastCheckedAt
		row.LastProbeFingerprint = existing.LastProbeFingerprint
		row.LastRunMs = existing.LastRunMs
		row.LastStatus = existing.LastStatus
		row.LastSummary = existing.LastSummary
		row.RunCount = existing.RunCount
		row.CreatedAt = existing.CreatedAt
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
