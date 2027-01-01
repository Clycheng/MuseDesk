package genesis

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// EngineInvoker runs one isolated read-only prompt against a local AI engine and returns its text reply.
type EngineInvoker func(ctx context.Context, engineID protocol.EngineID, systemPrompt, userPrompt string) (string, error)

// RunRequest configures a 4-act genesis ("create") or 2-act specialization ("specialize") run.
type RunRequest struct {
	GenesisID      string
	Mode           string // "create" | "specialize"
	Prompt         string
	Engine         protocol.EngineID
	Locale         string
	BasePreset     *BasePresetInput
	Files          []UploadedFile
	OfficialSkills []OfficialSkillOption
	ExistingNames  []string

	// Injectable timings for fast deterministic tests.
	Act1Timeout time.Duration
	Act2Timeout time.Duration
	Act3Timeout time.Duration

	Invoke  EngineInvoker
	OnEvent func(Event)
}

type genesisRunState struct {
	mode                string
	fileReports         []FileReport
	materialSummary     string
	identity            Identity
	degraded            bool
	degradedReason      []string
	presetID            string
	baseRefs            []protocol.SkillRef
	prefetchedSkills    *unifiedSkillsResult
	prefetchedRehearsal *Rehearsal
	matchedIDs          []string
	customSkill         *CustomSkill
	rehearsal           *Rehearsal
}

// Run executes the real multi-act Cangjie genesis / specialization workflow locally.
// It never writes any skill or agent to disk — the caller commits atomically on `confirm`.
func Run(ctx context.Context, req RunRequest) (*Draft, error) {
	startedAt := time.Now()
	mode := req.Mode
	if mode != ModeSpecialize {
		mode = ModeCreate
	}
	if req.Act1Timeout <= 0 {
		req.Act1Timeout = 120 * time.Second
	}
	if req.Act2Timeout <= 0 {
		req.Act2Timeout = 75 * time.Second
	}
	if req.Act3Timeout <= 0 {
		req.Act3Timeout = 60 * time.Second
	}
	emit := func(ev Event) {
		ev.GenesisID = req.GenesisID
		ev.Mode = mode
		ev.ElapsedMs = time.Since(startedAt).Milliseconds()
		if req.OnEvent != nil {
			req.OnEvent(ev)
		}
	}
	if req.Invoke == nil {
		return nil, errors.New("missing engine invoker")
	}

	fileReports, materialSummary := extractUploadedMaterials(ctx, req.Files)
	st := &genesisRunState{
		mode:            mode,
		fileReports:     fileReports,
		materialSummary: materialSummary,
	}

	if err := runStepAct1(ctx, req, st, emit); err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		emit(Event{Act: ActSkills, Status: StatusCancelled, Progress: 32, ErrorCode: "cancelled"})
		return nil, err
	}
	if err := runStepAct2(ctx, req, st, emit); err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		emit(Event{Act: ActRehearsal, Status: StatusCancelled, Progress: 68, ErrorCode: "cancelled"})
		return nil, err
	}
	if err := runStepAct3(ctx, req, st, emit); err != nil {
		return nil, err
	}

	draft := assembleGenesisDraft(req, st)
	emit(Event{
		Act:            ActReady,
		Status:         StatusCompleted,
		Progress:       100,
		Degraded:       st.degraded,
		DegradedReason: draft.DegradedReason,
		Draft:          draft,
	})
	return draft, nil
}

// extractUploadedMaterials extracts local files with zero external dependencies and summarizes text.
func extractUploadedMaterials(ctx context.Context, files []UploadedFile) ([]FileReport, string) {
	fileReports := make([]FileReport, 0, len(files))
	extracted := make([]ExtractedMaterial, 0, len(files))
	for _, f := range files {
		mat := ExtractFileText(ctx, f)
		extracted = append(extracted, mat)
		fileReports = append(fileReports, FileReport{
			FileID:    mat.FileID,
			FileName:  mat.FileName,
			Status:    mat.Status,
			Reason:    mat.Reason,
			CharCount: len([]rune(mat.Text)),
		})
	}
	_, materialSummary := SliceMaterials(extracted, MaxTotalExtractRune)
	return fileReports, materialSummary
}

func assembleGenesisDraft(req RunRequest, st *genesisRunState) *Draft {
	return &Draft{
		Name:                    st.identity.Name,
		Role:                    st.identity.Role,
		Grad:                    clampGrad(st.identity.Grad),
		Engine:                  req.Engine,
		PresetID:                st.presetID,
		Summary:                 truncateRunesClean(st.identity.Summary, protocol.MaxProfileSummaryRunes),
		Strengths:               sanitizeNonEmptySlice(st.identity.Strengths, protocol.MaxProfileStrengths),
		RedLines:                sanitizeNonEmptySlice(st.identity.RedLines, 3),
		Instructions:            truncateRunesClean(st.identity.Instructions, protocol.MaxProfileInstructionsRunes),
		Greeting:                truncateRunesClean(st.identity.Greeting, MaxGreetingRunes),
		ExamplePrompts:          sanitizeNonEmptySlice(st.identity.ExamplePrompts, protocol.MaxProfileExamplePrompts),
		MatchedOfficialSkillIDs: st.matchedIDs,
		SkillRefs:               buildSkillRefsFromIDs(st.matchedIDs, st.baseRefs),
		CustomSkill:             st.customSkill,
		Files:                   st.fileReports,
		Rehearsal:               st.rehearsal,
		Degraded:                st.degraded,
		DegradedReason:          strings.Join(st.degradedReason, ","),
	}
}
