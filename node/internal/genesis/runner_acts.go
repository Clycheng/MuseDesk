package genesis

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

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

type act2Payload struct {
	MatchedOfficialSkillIDs []string     `json:"matchedOfficialSkillIds"`
	EnhancedInstructions    string       `json:"enhancedInstructions"`
	CustomSkill             *CustomSkill `json:"customSkill"`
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
