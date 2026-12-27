package genesis

import "github.com/musedesk/musedesk/node/internal/protocol"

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
