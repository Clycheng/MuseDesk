package protocol

import (
	"encoding/json"
	"strings"
)

type WorkflowGateMode string

const (
	WorkflowGateCheckpoint WorkflowGateMode = "checkpoint"
	WorkflowGateAuto       WorkflowGateMode = "auto"
)

type WorkflowStatus string

const (
	WorkflowStatusIdle            WorkflowStatus = "idle"
	WorkflowStatusRunning         WorkflowStatus = "running"
	WorkflowStatusWaitingApproval WorkflowStatus = "waiting_approval"
	WorkflowStatusBlocked         WorkflowStatus = "blocked"
	WorkflowStatusCompleted       WorkflowStatus = "completed"
	WorkflowStatusCancelled       WorkflowStatus = "cancelled"
)

type WorkflowStepStatus string

const (
	WorkflowStepPending         WorkflowStepStatus = "pending"
	WorkflowStepRunning         WorkflowStepStatus = "running"
	WorkflowStepWaitingApproval WorkflowStepStatus = "waiting_approval"
	WorkflowStepBlocked         WorkflowStepStatus = "blocked"
	WorkflowStepDone            WorkflowStepStatus = "done"
)

type WorkflowDeliverable struct {
	ID        string `json:"id"`
	StepID    string `json:"stepId"`
	StepIndex int    `json:"stepIndex"`
	AgentID   string `json:"agentId"`
	AgentName string `json:"agentName"`
	Title     string `json:"title"`
	Summary   string `json:"summary"`
	Content   string `json:"content"`
	FilePath  string `json:"filePath,omitempty"`
	FileName  string `json:"fileName,omitempty"`
	FileSize  int64  `json:"fileSize,omitempty"`
	Round     int    `json:"round"`
	TS        int64  `json:"ts"`
}

type WorkflowStep struct {
	StepID                string                `json:"stepId"`
	Title                 string                `json:"title"`
	AgentID               string                `json:"agentId"`
	PresetID              string                `json:"presetId,omitempty"`
	IsReviewStep          bool                  `json:"isReviewStep"`
	RejectTargetStepIndex *int                  `json:"rejectTargetStepIndex,omitempty"`
	Status                WorkflowStepStatus    `json:"status"`
	BounceCount           int                   `json:"bounceCount"`
	LastRejectReason      string                `json:"lastRejectReason,omitempty"`
	Deliverables          []WorkflowDeliverable `json:"deliverables"`
}

type WorkflowState struct {
	TemplateID          string           `json:"templateId,omitempty"`
	GateMode            WorkflowGateMode `json:"gateMode"`
	Status              WorkflowStatus   `json:"status"`
	Goal                string           `json:"goal,omitempty"`
	CurrentStepIndex    int              `json:"currentStepIndex"`
	MaxBounces          int              `json:"maxBounces"`
	ActiveRound         int              `json:"activeRound"`
	BlockedReason       string           `json:"blockedReason,omitempty"`
	BlockedDraftSummary string           `json:"blockedDraftSummary,omitempty"`
	Steps               []WorkflowStep   `json:"steps"`
	UpdatedAt           int64            `json:"updatedAt"`
}

type MessageWorkflowMeta struct {
	RunRound        int    `json:"runRound"`
	StepID          string `json:"stepId"`
	StepIndex       int    `json:"stepIndex"`
	StepTitle       string `json:"stepTitle"`
	Kind            string `json:"kind"` // "deliverable" | "process" | "steer" | "review_reject"
	Attempt         int    `json:"attempt,omitempty"`
	DeliverableID   string `json:"deliverableId,omitempty"`
	TargetAgentName string `json:"targetAgentName,omitempty"`
}

func NormalizeWorkflowGateMode(m WorkflowGateMode) WorkflowGateMode {
	if strings.ToLower(strings.TrimSpace(string(m))) == string(WorkflowGateAuto) {
		return WorkflowGateAuto
	}
	return WorkflowGateCheckpoint
}

func NormalizeWorkflowState(w *WorkflowState) *WorkflowState {
	if w == nil || len(w.Steps) == 0 {
		return nil
	}
	cp := CloneWorkflowState(w)
	cp.GateMode = NormalizeWorkflowGateMode(cp.GateMode)
	if cp.MaxBounces < 1 {
		cp.MaxBounces = 2
	}
	if cp.MaxBounces > 5 {
		cp.MaxBounces = 5
	}
	if cp.Status == "" {
		cp.Status = WorkflowStatusIdle
	}
	if cp.CurrentStepIndex < 0 {
		cp.CurrentStepIndex = 0
	}
	if cp.CurrentStepIndex >= len(cp.Steps) {
		cp.CurrentStepIndex = len(cp.Steps) - 1
	}
	for i := range cp.Steps {
		if cp.Steps[i].Status == "" {
			cp.Steps[i].Status = WorkflowStepPending
		}
		if cp.Steps[i].Deliverables == nil {
			cp.Steps[i].Deliverables = []WorkflowDeliverable{}
		}
		if cp.Steps[i].IsReviewStep && cp.Steps[i].RejectTargetStepIndex == nil && i > 0 {
			prev := i - 1
			cp.Steps[i].RejectTargetStepIndex = &prev
		}
		if cp.Steps[i].RejectTargetStepIndex != nil {
			idx := *cp.Steps[i].RejectTargetStepIndex
			if idx < 0 || idx >= i {
				if i > 0 {
					prev := i - 1
					cp.Steps[i].RejectTargetStepIndex = &prev
				} else {
					cp.Steps[i].RejectTargetStepIndex = nil
				}
			}
		}
	}
	return cp
}

func CloneWorkflowState(w *WorkflowState) *WorkflowState {
	if w == nil {
		return nil
	}
	cp := *w
	if w.Steps != nil {
		cp.Steps = make([]WorkflowStep, len(w.Steps))
		for i, st := range w.Steps {
			stCopy := st
			if st.RejectTargetStepIndex != nil {
				v := *st.RejectTargetStepIndex
				stCopy.RejectTargetStepIndex = &v
			}
			if st.Deliverables != nil {
				stCopy.Deliverables = make([]WorkflowDeliverable, len(st.Deliverables))
				copy(stCopy.Deliverables, st.Deliverables)
			} else {
				stCopy.Deliverables = []WorkflowDeliverable{}
			}
			cp.Steps[i] = stCopy
		}
	}
	return &cp
}

func MarshalWorkflowState(w *WorkflowState) string {
	norm := NormalizeWorkflowState(w)
	if norm == nil {
		return ""
	}
	raw, err := json.Marshal(norm)
	if err != nil {
		return ""
	}
	return string(raw)
}

func UnmarshalWorkflowState(raw string) *WorkflowState {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	var w WorkflowState
	if err := json.Unmarshal([]byte(trimmed), &w); err != nil {
		return nil
	}
	return NormalizeWorkflowState(&w)
}

func MarshalMessageWorkflowMeta(m *MessageWorkflowMeta) string {
	if m == nil || strings.TrimSpace(m.Kind) == "" {
		return ""
	}
	raw, err := json.Marshal(m)
	if err != nil {
		return ""
	}
	return string(raw)
}

func UnmarshalMessageWorkflowMeta(raw string) *MessageWorkflowMeta {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	var m MessageWorkflowMeta
	if err := json.Unmarshal([]byte(trimmed), &m); err != nil || strings.TrimSpace(m.Kind) == "" {
		return nil
	}
	return &m
}
