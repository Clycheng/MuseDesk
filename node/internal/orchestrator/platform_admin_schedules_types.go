package orchestrator

import (
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	AdminMaxSchedulesPerPlan     = 5
	AdminMaxSchedulesList        = 50
	AdminMaxActiveSchedulesPerWS = 20
	AdminMaxScheduleNameRunes    = 48
	AdminMaxSchedulePromptRunes  = 2000
	AdminMinCronInterval         = 5 * time.Minute
	AdminMinOnceLeadTime         = 30 * time.Second
)

type AdminScheduleItem struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	ThreadID       string `json:"threadId"`
	ThreadName     string `json:"threadName"`
	WorkspaceID    string `json:"workspaceId"`
	Kind           string `json:"kind"`
	CronExpr       string `json:"cronExpr,omitempty"`
	RunAtMs        int64  `json:"runAtMs,omitempty"`
	Enabled        bool   `json:"enabled"`
	NotifyChannels bool   `json:"notifyChannels"`
	ProbeType      string `json:"probeType,omitempty"`
	NextRunMs      int64  `json:"nextRunMs"`
	LastRunMs      int64  `json:"lastRunMs"`
	LastStatus     string `json:"lastStatus,omitempty"`
	RunCount       int    `json:"runCount"`
}

type AdminUpsertScheduleInput struct {
	ID                string `json:"id,omitempty"`
	Name              string `json:"name"`
	ThreadID          string `json:"threadId"`
	Prompt            string `json:"prompt"`
	Kind              string `json:"kind"`
	CronExpr          string `json:"cronExpr,omitempty"`
	RunAtMs           int64  `json:"runAtMs,omitempty"`
	Enabled           *bool  `json:"enabled,omitempty"`
	NotifyChannels    *bool  `json:"notifyChannels,omitempty"`
	ProbeType         string `json:"probeType,omitempty"`
	OverwriteExisting bool   `json:"overwriteExisting,omitempty"`
}

type AdminToggleScheduleInput struct {
	ScheduleID string `json:"scheduleId"`
	Enabled    bool   `json:"enabled"`
}

type AdminPlanUpsertSchedulePreview struct {
	ID             string `json:"id,omitempty"`
	Action         string `json:"action"`
	Name           string `json:"name"`
	ThreadID       string `json:"threadId"`
	ThreadName     string `json:"threadName"`
	WorkspaceID    string `json:"workspaceId"`
	Kind           string `json:"kind"`
	CronExpr       string `json:"cronExpr,omitempty"`
	RunAtMs        int64  `json:"runAtMs,omitempty"`
	Enabled        bool   `json:"enabled"`
	NotifyChannels bool   `json:"notifyChannels"`
	ProbeType      string `json:"probeType,omitempty"`
}

type AdminPlanToggleSchedulePreview struct {
	ScheduleID  string `json:"scheduleId"`
	Name        string `json:"name"`
	ThreadID    string `json:"threadId"`
	ThreadName  string `json:"threadName"`
	WorkspaceID string `json:"workspaceId"`
	Enabled     bool   `json:"enabled"`
}

type AdminScheduleActionRef struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	ThreadID  string `json:"threadId"`
	Kind      string `json:"kind"`
	Enabled   bool   `json:"enabled"`
	NextRunMs int64  `json:"nextRunMs"`
}

type preparedUpsertSchedule struct {
	Preview AdminPlanUpsertSchedulePreview
	Row     storage.ScheduleRow
}

type preparedToggleSchedule struct {
	Preview AdminPlanToggleSchedulePreview
	ID      string
	Enabled bool
}

type preparedSchedulePlan struct {
	Upserts []preparedUpsertSchedule
	Toggles []preparedToggleSchedule
}

func (p *preparedSchedulePlan) hasOps() bool {
	return p != nil && (len(p.Upserts) > 0 || len(p.Toggles) > 0)
}
