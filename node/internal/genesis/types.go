package genesis

import (
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// ErrorCode constants emitted when Act 1 fails instead of fabricating a placeholder employee.
const (
	ErrCodeAct1Timeout     = "act1_timeout"
	ErrCodeAct1EngineError = "act1_engine_error"
	ErrCodeAct1ParseFailed = "act1_parse_failed"
)

// FailureError is a structured genesis failure returned when the local AI engine
// cannot produce a real employee identity (never silently replaced with a fake template).
type FailureError struct {
	Code   string
	Engine protocol.EngineID
	Detail string
	Cause  error
}

func (e *FailureError) Error() string {
	if e == nil {
		return ""
	}
	if e.Cause != nil {
		return fmt.Sprintf("genesis %s (%s): %v", e.Code, e.Engine, e.Cause)
	}
	return fmt.Sprintf("genesis %s (%s): %s", e.Code, e.Engine, e.Detail)
}

func (e *FailureError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Cause
}

// UserMessage builds a concise, actionable localized message for the Genesis error card.
func (e *FailureError) UserMessage(locale string) string {
	eng := strings.TrimSpace(string(e.Engine))
	if eng == "" {
		eng = "local engine"
	}
	en := isEnglishLocale(locale)
	switch e.Code {
	case ErrCodeAct1Timeout:
		if en {
			return fmt.Sprintf("Engine %s timed out while crafting the employee profile. Please retry or switch to another engine.", eng)
		}
		return fmt.Sprintf("引擎 %s 生成员工设定超时，请点击重试或切换其他引擎后再试。", eng)
	case ErrCodeAct1ParseFailed:
		if en {
			return fmt.Sprintf("Engine %s did not return a valid structured profile. Please retry or switch to another engine.", eng)
		}
		return fmt.Sprintf("引擎 %s 返回的结果格式不符合要求，未生成有效员工设定，请重试或切换其他引擎。", eng)
	default:
		detail := strings.TrimSpace(e.Detail)
		if detail != "" {
			detail = truncateRunesClean(detail, 110)
			if en {
				return fmt.Sprintf("Engine %s failed during creation (%s). Please retry or switch engine.", eng, detail)
			}
			return fmt.Sprintf("引擎 %s 创生调用失败（%s），请检查登录状态或切换引擎后重试。", eng, detail)
		}
		if en {
			return fmt.Sprintf("Engine %s failed during creation. Please check engine status or switch engine and retry.", eng)
		}
		return fmt.Sprintf("引擎 %s 创生调用失败，请检查本机登录状态或切换引擎后重试。", eng)
	}
}

const (
	ModeCreate     = "create"
	ModeSpecialize = "specialize"

	ActIdentity  = "act1_identity"
	ActSkills    = "act2_skills"
	ActRehearsal = "act3_rehearsal"
	ActReady     = "act4_ready"

	StatusStarted   = "started"
	StatusCompleted = "completed"
	StatusSkipped   = "skipped"
	StatusError     = "error"
	StatusCancelled = "cancelled"

	MaxFilesCount       = 5
	MaxSingleFileBytes  = 10 << 20 // 10 MiB
	MaxTotalFilesBytes  = 25 << 20 // 25 MiB
	MaxChunkRawBytes    = 512 << 10 // 512 KiB
	MaxTotalExtractRune = 18000
	MinPerFileRune      = 3000
	MaxGreetingRunes    = 600
	MaxPromptRunes      = 2000
)

type FileReport struct {
	FileID    string `json:"fileId"`
	FileName  string `json:"fileName"`
	Status    string `json:"status"` // "studied" | "skipped"
	Reason    string `json:"reason,omitempty"`
	CharCount int    `json:"charCount,omitempty"`
}

type Identity struct {
	Name           string   `json:"name"`
	Role           string   `json:"role"`
	Summary        string   `json:"summary"`
	Strengths      []string `json:"strengths"`
	Principles     string   `json:"principles,omitempty"`
	RedLines       []string `json:"redLines"`
	Instructions   string   `json:"instructions"`
	Greeting       string   `json:"greeting"`
	ExamplePrompts []string `json:"examplePrompts"`
	Grad           int      `json:"grad"`
}

type CustomSkill struct {
	SkillID       string   `json:"skillId"`
	DisplayName   string   `json:"displayName"`
	DisplayNameEn string   `json:"displayNameEn,omitempty"`
	Description   string   `json:"description"`
	Trigger       string   `json:"trigger,omitempty"`
	Steps         []string `json:"steps,omitempty"`
	AntiPatterns  []string `json:"antiPatterns,omitempty"`
	Checklist     []string `json:"checklist,omitempty"`
	Markdown      string   `json:"markdown"`
}

type Rehearsal struct {
	Challenge      string `json:"challenge"`
	BlindSpot      string `json:"blindSpot"`
	ReinforcedRule string `json:"reinforcedRule"`
}

type BasePresetInput struct {
	PresetID       string              `json:"presetId"`
	Name           string              `json:"name"`
	Role           string              `json:"role"`
	Grad           int                 `json:"grad"`
	Summary        string              `json:"summary"`
	Strengths      []string            `json:"strengths"`
	RedLines       []string            `json:"redLines"`
	Instructions   string              `json:"instructions"`
	Greeting       string              `json:"greeting"`
	ExamplePrompts []string            `json:"examplePrompts"`
	SkillRefs      []protocol.SkillRef `json:"skillRefs"`
}

type Draft struct {
	Name                    string              `json:"name"`
	Role                    string              `json:"role"`
	Grad                    int                 `json:"grad"`
	Engine                  protocol.EngineID   `json:"engine,omitempty"`
	PresetID                string              `json:"presetId,omitempty"`
	Summary                 string              `json:"summary"`
	Strengths               []string            `json:"strengths"`
	RedLines                []string            `json:"redLines"`
	Instructions            string              `json:"instructions"`
	Greeting                string              `json:"greeting"`
	ExamplePrompts          []string            `json:"examplePrompts"`
	MatchedOfficialSkillIDs []string            `json:"matchedOfficialSkillIds"`
	SkillRefs               []protocol.SkillRef `json:"skillRefs"`
	CustomSkill             *CustomSkill        `json:"customSkill,omitempty"`
	Files                   []FileReport        `json:"files,omitempty"`
	Rehearsal               *Rehearsal          `json:"rehearsal,omitempty"`
	Degraded                bool                `json:"degraded,omitempty"`
	DegradedReason          string              `json:"degradedReason,omitempty"`
}

type Event struct {
	GenesisID               string       `json:"genesisId"`
	Mode                    string       `json:"mode"`
	Act                     string       `json:"act"`
	Status                  string       `json:"status"`
	Progress                int          `json:"progress"`
	ElapsedMs               int64        `json:"elapsedMs"`
	Message                 string       `json:"message,omitempty"`
	Degraded                bool         `json:"degraded,omitempty"`
	DegradedReason          string       `json:"degradedReason,omitempty"`
	ErrorCode               string       `json:"errorCode,omitempty"`
	Identity                *Identity    `json:"identity,omitempty"`
	Files                   []FileReport `json:"files,omitempty"`
	MatchedOfficialSkillIDs []string     `json:"matchedOfficialSkillIds,omitempty"`
	CustomSkill             *CustomSkill `json:"customSkill,omitempty"`
	Rehearsal               *Rehearsal   `json:"rehearsal,omitempty"`
	Draft                   *Draft       `json:"draft,omitempty"`
}

type UploadedFile struct {
	FileID   string
	FileName string
	Path     string
	Size     int64
}

type OfficialSkillOption struct {
	ID          string
	DisplayName string
	Category    string
	Description string
}
