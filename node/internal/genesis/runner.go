package genesis

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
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

	// Pre-extract local files (zero external deps, 100% local, never fails the whole flow on scanned PDFs).
	fileReports := make([]FileReport, 0, len(req.Files))
	extracted := make([]ExtractedMaterial, 0, len(req.Files))
	for _, f := range req.Files {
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

	var (
		identity            Identity
		degraded            bool
		degradedReason      []string
		presetID            string
		baseRefs            []protocol.SkillRef
		prefetchedSkills    *unifiedSkillsResult
		prefetchedRehearsal *Rehearsal
	)

	// =========================================================================
	// Act 1: Identity Distillation (create mode uses 1-shot unified synthesis
	// to cut 3 sequential CLI cold-boots down to 1; falls back seamlessly if
	// the model only returns flat identity JSON).
	// =========================================================================
	if mode == ModeSpecialize && req.BasePreset != nil {
		bp := req.BasePreset
		presetID = strings.TrimSpace(bp.PresetID)
		baseRefs = append([]protocol.SkillRef(nil), bp.SkillRefs...)
		identity = Identity{
			Name:           DefaultSpecializedName(bp.Name, req.Locale, req.ExistingNames),
			Role:           strings.TrimSpace(bp.Role),
			Summary:        strings.TrimSpace(bp.Summary),
			Strengths:      sanitizeNonEmptySlice(bp.Strengths, protocol.MaxProfileStrengths),
			RedLines:       sanitizeNonEmptySlice(bp.RedLines, 3),
			Instructions:   strings.TrimSpace(bp.Instructions),
			Greeting:       strings.TrimSpace(bp.Greeting),
			ExamplePrompts: sanitizeNonEmptySlice(bp.ExamplePrompts, 3),
			Grad:           clampGrad(bp.Grad),
		}
		emit(Event{
			Act:      ActIdentity,
			Status:   StatusCompleted,
			Progress: 30,
			Identity: &identity,
		})
	} else {
		emit(Event{
			Act:      ActIdentity,
			Status:   StatusStarted,
			Progress: 8,
			Message:  "Distilling identity and working rules",
		})
		if err := ctx.Err(); err != nil {
			emit(Event{Act: ActIdentity, Status: StatusCancelled, Progress: 8, ErrorCode: "cancelled"})
			return nil, err
		}

		res, err := runAct1Unified(ctx, req, materialSummary)
		if err != nil {
			if errors.Is(err, context.Canceled) || ctx.Err() != nil {
				emit(Event{Act: ActIdentity, Status: StatusCancelled, Progress: 12, ErrorCode: "cancelled"})
				return nil, context.Canceled
			}
			var failErr *FailureError
			if !errors.As(err, &failErr) {
				failErr = &FailureError{
					Code:   ErrCodeAct1EngineError,
					Engine: req.Engine,
					Detail: err.Error(),
					Cause:  err,
				}
			}
			emit(Event{
				Act:       ActIdentity,
				Status:    StatusError,
				Progress:  12,
				ErrorCode: failErr.Code,
				Message:   failErr.UserMessage(req.Locale),
			})
			return nil, failErr
		}
		res.identity.Name = ResolveUniqueName(res.identity.Name, req.ExistingNames)
		identity = res.identity
		prefetchedSkills = res.skills
		prefetchedRehearsal = res.rehearsal
		emit(Event{
			Act:      ActIdentity,
			Status:   StatusCompleted,
			Progress: 32,
			Degraded: degraded,
			Identity: &identity,
		})
	}

	if err := ctx.Err(); err != nil {
		emit(Event{Act: ActSkills, Status: StatusCancelled, Progress: 32, ErrorCode: "cancelled"})
		return nil, err
	}

	// =========================================================================
	// Act 2: Local Material Study + Official Skill Matching + Zero-Script Custom Skill
	// =========================================================================
	emit(Event{
		Act:      ActSkills,
		Status:   StatusStarted,
		Progress: 42,
		Files:    fileReports,
		Message:  "Studying local materials and forging skills",
	})

	var (
		matchedIDs           []string
		customSkill          *CustomSkill
		enhancedInstructions string
		act2Err              error
	)
	if prefetchedSkills != nil {
		matchedIDs = prefetchedSkills.matchedIDs
		customSkill = prefetchedSkills.customSkill
		enhancedInstructions = prefetchedSkills.enhancedInstructions
	} else {
		matchedIDs, customSkill, enhancedInstructions, act2Err = runAct2Skills(ctx, req, identity, materialSummary)
	}
	if act2Err != nil {
		if errors.Is(act2Err, context.Canceled) || ctx.Err() != nil {
			emit(Event{Act: ActSkills, Status: StatusCancelled, Progress: 45, ErrorCode: "cancelled"})
			return nil, context.Canceled
		}
		// Graceful degradation on timeout or weak JSON output.
		degraded = true
		degradedReason = append(degradedReason, "act2_skipped")
		matchedIDs = matchOfficialSkillsByKeyword(req.Prompt+" "+identity.Role+" "+identity.Summary, req.OfficialSkills)
		emit(Event{
			Act:                     ActSkills,
			Status:                  StatusSkipped,
			Progress:                66,
			Degraded:                true,
			DegradedReason:          "act2_skipped",
			Files:                   fileReports,
			MatchedOfficialSkillIDs: matchedIDs,
		})
	} else {
		if len(matchedIDs) == 0 && len(baseRefs) == 0 {
			matchedIDs = matchOfficialSkillsByKeyword(req.Prompt+" "+identity.Role+" "+identity.Summary, req.OfficialSkills)
		}
		if strings.TrimSpace(enhancedInstructions) != "" {
			identity.Instructions = truncateRunesClean(enhancedInstructions, protocol.MaxProfileInstructionsRunes)
		}
		emit(Event{
			Act:                     ActSkills,
			Status:                  StatusCompleted,
			Progress:                68,
			Degraded:                degraded,
			Files:                   fileReports,
			MatchedOfficialSkillIDs: matchedIDs,
			CustomSkill:             customSkill,
		})
	}

	if err := ctx.Err(); err != nil {
		emit(Event{Act: ActRehearsal, Status: StatusCancelled, Progress: 68, ErrorCode: "cancelled"})
		return nil, err
	}

	// =========================================================================
	// Act 3: Pre-Hire Rehearsal (create mode only; specialize skips straight to Act 4)
	// =========================================================================
	var rehearsal *Rehearsal
	if mode == ModeCreate {
		emit(Event{
			Act:      ActRehearsal,
			Status:   StatusStarted,
			Progress: 74,
			Message:  "Running pre-hire rehearsal",
		})
		var (
			reh     *Rehearsal
			act3Err error
		)
		if prefetchedRehearsal != nil {
			reh = prefetchedRehearsal
		} else {
			reh, act3Err = runAct3Rehearsal(ctx, req, identity, customSkill, materialSummary)
		}
		if act3Err != nil {
			if errors.Is(act3Err, context.Canceled) || ctx.Err() != nil {
				emit(Event{Act: ActRehearsal, Status: StatusCancelled, Progress: 76, ErrorCode: "cancelled"})
				return nil, context.Canceled
			}
			degraded = true
			degradedReason = append(degradedReason, "act3_skipped")
			emit(Event{
				Act:            ActRehearsal,
				Status:         StatusSkipped,
				Progress:       92,
				Degraded:       true,
				DegradedReason: "act3_skipped",
			})
		} else {
			rehearsal = reh
			if rule := strings.TrimSpace(reh.ReinforcedRule); rule != "" {
				suffix := "\n\n【岗前演练补强红线】\n- " + rule
				if isEnglishLocale(req.Locale) {
					suffix = "\n\n[Pre-Hire Rehearsal Guardrail]\n- " + rule
				}
				identity.Instructions = truncateRunesClean(identity.Instructions+suffix, protocol.MaxProfileInstructionsRunes)
			}
			emit(Event{
				Act:       ActRehearsal,
				Status:    StatusCompleted,
				Progress:  92,
				Degraded:  degraded,
				Rehearsal: rehearsal,
			})
		}
	}

	// =========================================================================
	// Act 4: Final Editable Draft Ready (never persisted until `confirm`)
	// =========================================================================
	skillRefs := buildSkillRefsFromIDs(matchedIDs, baseRefs)
	draft := &Draft{
		Name:                    identity.Name,
		Role:                    identity.Role,
		Grad:                    clampGrad(identity.Grad),
		Engine:                  req.Engine,
		PresetID:                presetID,
		Summary:                 truncateRunesClean(identity.Summary, protocol.MaxProfileSummaryRunes),
		Strengths:               sanitizeNonEmptySlice(identity.Strengths, protocol.MaxProfileStrengths),
		RedLines:                sanitizeNonEmptySlice(identity.RedLines, 3),
		Instructions:            truncateRunesClean(identity.Instructions, protocol.MaxProfileInstructionsRunes),
		Greeting:                truncateRunesClean(identity.Greeting, MaxGreetingRunes),
		ExamplePrompts:          sanitizeNonEmptySlice(identity.ExamplePrompts, protocol.MaxProfileExamplePrompts),
		MatchedOfficialSkillIDs: matchedIDs,
		SkillRefs:               skillRefs,
		CustomSkill:             customSkill,
		Files:                   fileReports,
		Rehearsal:               rehearsal,
		Degraded:                degraded,
		DegradedReason:          strings.Join(degradedReason, ","),
	}

	emit(Event{
		Act:            ActReady,
		Status:         StatusCompleted,
		Progress:       100,
		Degraded:       degraded,
		DegradedReason: draft.DegradedReason,
		Draft:          draft,
	})
	return draft, nil
}

type unifiedCreatePayload struct {
	Identity                *Identity    `json:"identity"`
	MatchedOfficialSkillIDs []string     `json:"matchedOfficialSkillIds"`
	EnhancedInstructions    string       `json:"enhancedInstructions"`
	CustomSkill             *CustomSkill `json:"customSkill"`
	Rehearsal               *Rehearsal   `json:"rehearsal"`
}

type unifiedSkillsResult struct {
	matchedIDs           []string
	customSkill          *CustomSkill
	enhancedInstructions string
}

type unifiedRunResult struct {
	identity  Identity
	skills    *unifiedSkillsResult
	rehearsal *Rehearsal
}

func runAct1Unified(ctx context.Context, req RunRequest, materialSummary string) (unifiedRunResult, error) {
	userPrompt := buildUnifiedCreateUserPrompt(req, req.OfficialSkills, materialSummary)
	var lastRaw string
	var lastParseErr error
	for attempt := 0; attempt < 2; attempt++ {
		stepCtx, cancel := context.WithTimeout(ctx, req.Act1Timeout)
		promptToSend := userPrompt
		if attempt == 1 {
			promptToSend = userPrompt + "\n\n[FORMAT REPAIR] Your previous output was not valid JSON matching the required schema (" + lastParseErr.Error() + "). Return ONLY a single valid JSON object with non-empty name, role, summary, and instructions, with no extra markdown or commentary.\nPrevious snippet:\n" + truncateRunesClean(lastRaw, 400)
		}
		raw, err := req.Invoke(stepCtx, req.Engine, unifiedCreateSystemPrompt, promptToSend)
		cancel()
		if err != nil {
			if ctx.Err() != nil {
				return unifiedRunResult{}, context.Canceled
			}
			if errors.Is(err, context.DeadlineExceeded) {
				return unifiedRunResult{}, &FailureError{
					Code:   ErrCodeAct1Timeout,
					Engine: req.Engine,
					Detail: "timeout",
					Cause:  err,
				}
			}
			return unifiedRunResult{}, &FailureError{
				Code:   ErrCodeAct1EngineError,
				Engine: req.Engine,
				Detail: err.Error(),
				Cause:  err,
			}
		}
		lastRaw = raw
		unified, parseErr := parseUnifiedCreate(raw, req)
		if parseErr == nil {
			return unified, nil
		}
		lastParseErr = parseErr
		slog.Warn("genesis act1 parse failed",
			"genesisId", req.GenesisID,
			"engine", string(req.Engine),
			"attempt", attempt+1,
			"err", parseErr,
			"rawLen", len(raw),
			"rawPreview", sanitizeLogPreview(raw, 400),
		)
	}
	return unifiedRunResult{}, &FailureError{
		Code:   ErrCodeAct1ParseFailed,
		Engine: req.Engine,
		Detail: lastParseErr.Error(),
		Cause:  lastParseErr,
	}
}

func sanitizeLogPreview(raw string, maxRunes int) string {
	cleaned := strings.Map(func(r rune) rune {
		if r == '\r' || r == '\n' || r == '\t' {
			return ' '
		}
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, raw)
	cleaned = strings.Join(strings.Fields(cleaned), " ")
	return truncateRunesClean(cleaned, maxRunes)
}

func parseUnifiedCreate(raw string, req RunRequest) (unifiedRunResult, error) {
	js, err := extractJSONObject(raw)
	if err != nil {
		return unifiedRunResult{}, err
	}
	var payload unifiedCreatePayload
	if err := json.Unmarshal(js, &payload); err == nil && payload.Identity != nil {
		id, idErr := normalizeParsedIdentity(*payload.Identity, req)
		if idErr == nil {
			out := unifiedRunResult{identity: id}
			matched := filterValidOfficialIDs(payload.MatchedOfficialSkillIDs, req.OfficialSkills)
			cs := normalizeCustomSkill(payload.CustomSkill)
			if cs != nil || len(matched) > 0 || len(payload.MatchedOfficialSkillIDs) > 0 {
				out.skills = &unifiedSkillsResult{
					matchedIDs:           matched,
					customSkill:          cs,
					enhancedInstructions: strings.TrimSpace(payload.EnhancedInstructions),
				}
			}
			if reh := normalizeRehearsal(payload.Rehearsal); reh != nil {
				out.rehearsal = reh
			}
			return out, nil
		}
	}
	// Fallback: accept flat Act 1 identity JSON (e.g. simpler models or multi-act mocks).
	id, err := parseAct1Identity(raw, req)
	if err != nil {
		return unifiedRunResult{}, err
	}
	return unifiedRunResult{identity: id}, nil
}

func parseAct1Identity(raw string, req RunRequest) (Identity, error) {
	js, err := extractJSONObject(raw)
	if err != nil {
		return Identity{}, err
	}
	var parsed Identity
	if err := json.Unmarshal(js, &parsed); err != nil {
		return Identity{}, err
	}
	return normalizeParsedIdentity(parsed, req)
}

func normalizeParsedIdentity(parsed Identity, req RunRequest) (Identity, error) {
	parsed.Name = strings.TrimSpace(parsed.Name)
	parsed.Role = strings.TrimSpace(parsed.Role)
	parsed.Summary = strings.TrimSpace(parsed.Summary)
	parsed.Instructions = strings.TrimSpace(parsed.Instructions)
	if parsed.Name == "" || parsed.Role == "" || parsed.Summary == "" || parsed.Instructions == "" {
		return Identity{}, errors.New("incomplete identity: name, role, summary, and instructions are required")
	}
	defStrengths, defRedLines, defGreeting, defExamples := defaultSecondaryIdentityFields(parsed.Name, parsed.Role, req.Locale)
	parsed.Summary = truncateRunesClean(parsed.Summary, protocol.MaxProfileSummaryRunes)
	parsed.Strengths = sanitizeNonEmptySlice(parsed.Strengths, protocol.MaxProfileStrengths)
	if len(parsed.Strengths) == 0 {
		parsed.Strengths = defStrengths
	}
	parsed.RedLines = sanitizeNonEmptySlice(parsed.RedLines, 3)
	if len(parsed.RedLines) == 0 {
		parsed.RedLines = defRedLines
	}
	parsed.Instructions = truncateRunesClean(parsed.Instructions, protocol.MaxProfileInstructionsRunes)
	parsed.Greeting = strings.TrimSpace(parsed.Greeting)
	if parsed.Greeting == "" {
		parsed.Greeting = defGreeting
	}
	parsed.Greeting = truncateRunesClean(parsed.Greeting, MaxGreetingRunes)
	parsed.ExamplePrompts = sanitizeNonEmptySlice(parsed.ExamplePrompts, 3)
	if len(parsed.ExamplePrompts) == 0 {
		parsed.ExamplePrompts = defExamples
	}
	parsed.Grad = clampGrad(parsed.Grad)
	return parsed, nil
}

func normalizeCustomSkill(raw *CustomSkill) *CustomSkill {
	if raw == nil || (strings.TrimSpace(raw.DisplayName) == "" && strings.TrimSpace(raw.SkillID) == "") {
		return nil
	}
	c := *raw
	c.SkillID = SlugifySafeSkillID(c.SkillID, "custom-playbook")
	c.DisplayName = truncateRunesClean(c.DisplayName, 40)
	c.DisplayNameEn = truncateRunesClean(c.DisplayNameEn, 60)
	c.Description = truncateRunesClean(c.Description, 160)
	c.Trigger = truncateRunesClean(c.Trigger, 200)
	c.Steps = sanitizeNonEmptySlice(c.Steps, 6)
	c.AntiPatterns = sanitizeNonEmptySlice(c.AntiPatterns, 5)
	c.Checklist = sanitizeNonEmptySlice(c.Checklist, 5)
	c.Markdown = BuildCustomSkillMarkdown(&c)
	return &c
}

func normalizeRehearsal(raw *Rehearsal) *Rehearsal {
	if raw == nil {
		return nil
	}
	reh := *raw
	reh.Challenge = truncateRunesClean(reh.Challenge, 220)
	reh.BlindSpot = truncateRunesClean(reh.BlindSpot, 220)
	reh.ReinforcedRule = truncateRunesClean(reh.ReinforcedRule, 200)
	if reh.Challenge == "" && reh.BlindSpot == "" && reh.ReinforcedRule == "" {
		return nil
	}
	return &reh
}

type act2Payload struct {
	MatchedOfficialSkillIDs []string     `json:"matchedOfficialSkillIds"`
	EnhancedInstructions    string       `json:"enhancedInstructions"`
	CustomSkill             *CustomSkill `json:"customSkill"`
}

func runAct2Skills(ctx context.Context, req RunRequest, identity Identity, materialSummary string) ([]string, *CustomSkill, string, error) {
	stepCtx, cancel := context.WithTimeout(ctx, req.Act2Timeout)
	defer cancel()
	raw, err := req.Invoke(stepCtx, req.Engine, act2SystemPrompt, buildAct2UserPrompt(req, identity, req.OfficialSkills, materialSummary))
	if err != nil {
		if ctx.Err() != nil {
			return nil, nil, "", context.Canceled
		}
		return nil, nil, "", err
	}
	js, err := extractJSONObject(raw)
	if err != nil {
		return nil, nil, "", err
	}
	var payload act2Payload
	if err := json.Unmarshal(js, &payload); err != nil {
		return nil, nil, "", err
	}
	matched := filterValidOfficialIDs(payload.MatchedOfficialSkillIDs, req.OfficialSkills)
	cs := normalizeCustomSkill(payload.CustomSkill)

	enhanced := strings.TrimSpace(payload.EnhancedInstructions)
	if req.Mode == ModeSpecialize && enhanced == "" && strings.TrimSpace(req.Prompt) != "" {
		note := "\n\n【业务特训补充要求】\n" + truncateRunesClean(req.Prompt, 400)
		if isEnglishLocale(req.Locale) {
			note = "\n\n[Custom Business Training]\n" + truncateRunesClean(req.Prompt, 400)
		}
		enhanced = truncateRunesClean(identity.Instructions+note, protocol.MaxProfileInstructionsRunes)
	}
	return matched, cs, enhanced, nil
}

func runAct3Rehearsal(ctx context.Context, req RunRequest, identity Identity, customSkill *CustomSkill, materialSummary string) (*Rehearsal, error) {
	stepCtx, cancel := context.WithTimeout(ctx, req.Act3Timeout)
	defer cancel()
	raw, err := req.Invoke(stepCtx, req.Engine, act3SystemPrompt, buildAct3UserPrompt(req, identity, customSkill, materialSummary))
	if err != nil {
		if ctx.Err() != nil {
			return nil, context.Canceled
		}
		return nil, err
	}
	js, err := extractJSONObject(raw)
	if err != nil {
		return nil, err
	}
	var reh Rehearsal
	if err := json.Unmarshal(js, &reh); err != nil {
		return nil, err
	}
	norm := normalizeRehearsal(&reh)
	if norm == nil {
		return nil, errors.New("empty rehearsal response")
	}
	return norm, nil
}

func clampGrad(g int) int {
	if g < 0 || g > 5 {
		return 0
	}
	return g
}
