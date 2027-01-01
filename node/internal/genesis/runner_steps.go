package genesis

import (
	"context"
	"errors"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func runStepAct1(ctx context.Context, req RunRequest, st *genesisRunState, emit func(Event)) error {
	// Act 1: Identity Distillation (create mode uses 1-shot unified synthesis
	// to cut 3 sequential CLI cold-boots down to 1; falls back seamlessly if
	// the model only returns flat identity JSON).
	if st.mode == ModeSpecialize && req.BasePreset != nil {
		bp := req.BasePreset
		st.presetID = strings.TrimSpace(bp.PresetID)
		st.baseRefs = append([]protocol.SkillRef(nil), bp.SkillRefs...)
		st.identity = Identity{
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
		emit(Event{Act: ActIdentity, Status: StatusCompleted, Progress: 30, Identity: &st.identity})
		return nil
	}

	emit(Event{Act: ActIdentity, Status: StatusStarted, Progress: 8, Message: "Distilling identity and working rules"})
	if err := ctx.Err(); err != nil {
		emit(Event{Act: ActIdentity, Status: StatusCancelled, Progress: 8, ErrorCode: "cancelled"})
		return err
	}

	res, err := runAct1Unified(ctx, req, st.materialSummary)
	if err != nil {
		if errors.Is(err, context.Canceled) || ctx.Err() != nil {
			emit(Event{Act: ActIdentity, Status: StatusCancelled, Progress: 12, ErrorCode: "cancelled"})
			return context.Canceled
		}
		var failErr *FailureError
		if !errors.As(err, &failErr) {
			failErr = &FailureError{Code: ErrCodeAct1EngineError, Engine: req.Engine, Detail: err.Error(), Cause: err}
		}
		emit(Event{
			Act:       ActIdentity,
			Status:    StatusError,
			Progress:  12,
			ErrorCode: failErr.Code,
			Message:   failErr.UserMessage(req.Locale),
		})
		return failErr
	}
	res.identity.Name = ResolveUniqueName(res.identity.Name, req.ExistingNames)
	st.identity = res.identity
	st.prefetchedSkills = res.skills
	st.prefetchedRehearsal = res.rehearsal
	emit(Event{Act: ActIdentity, Status: StatusCompleted, Progress: 32, Degraded: st.degraded, Identity: &st.identity})
	return nil
}

func runStepAct2(ctx context.Context, req RunRequest, st *genesisRunState, emit func(Event)) error {
	// Act 2: Local Material Study + Official Skill Matching + Zero-Script Custom Skill
	emit(Event{
		Act:      ActSkills,
		Status:   StatusStarted,
		Progress: 42,
		Files:    st.fileReports,
		Message:  "Studying local materials and forging skills",
	})

	var (
		matchedIDs           []string
		customSkill          *CustomSkill
		enhancedInstructions string
		act2Err              error
	)
	if st.prefetchedSkills != nil {
		matchedIDs = st.prefetchedSkills.matchedIDs
		customSkill = st.prefetchedSkills.customSkill
		enhancedInstructions = st.prefetchedSkills.enhancedInstructions
	} else {
		matchedIDs, customSkill, enhancedInstructions, act2Err = runAct2Skills(ctx, req, st.identity, st.materialSummary)
	}
	if act2Err != nil {
		if errors.Is(act2Err, context.Canceled) || ctx.Err() != nil {
			emit(Event{Act: ActSkills, Status: StatusCancelled, Progress: 45, ErrorCode: "cancelled"})
			return context.Canceled
		}
		// Graceful degradation on timeout or weak JSON output.
		st.degraded = true
		st.degradedReason = append(st.degradedReason, "act2_skipped")
		st.matchedIDs = matchOfficialSkillsByKeyword(req.Prompt+" "+st.identity.Role+" "+st.identity.Summary, req.OfficialSkills)
		emit(Event{
			Act:                     ActSkills,
			Status:                  StatusSkipped,
			Progress:                66,
			Degraded:                true,
			DegradedReason:          "act2_skipped",
			Files:                   st.fileReports,
			MatchedOfficialSkillIDs: st.matchedIDs,
		})
		return nil
	}

	if len(matchedIDs) == 0 && len(st.baseRefs) == 0 {
		matchedIDs = matchOfficialSkillsByKeyword(req.Prompt+" "+st.identity.Role+" "+st.identity.Summary, req.OfficialSkills)
	}
	if strings.TrimSpace(enhancedInstructions) != "" {
		st.identity.Instructions = truncateRunesClean(enhancedInstructions, protocol.MaxProfileInstructionsRunes)
	}
	st.matchedIDs = matchedIDs
	st.customSkill = customSkill
	emit(Event{
		Act:                     ActSkills,
		Status:                  StatusCompleted,
		Progress:                68,
		Degraded:                st.degraded,
		Files:                   st.fileReports,
		MatchedOfficialSkillIDs: matchedIDs,
		CustomSkill:             customSkill,
	})
	return nil
}

func runStepAct3(ctx context.Context, req RunRequest, st *genesisRunState, emit func(Event)) error {
	// Act 3: Pre-Hire Rehearsal (create mode only; specialize skips straight to Act 4)
	if st.mode != ModeCreate {
		return nil
	}
	emit(Event{Act: ActRehearsal, Status: StatusStarted, Progress: 74, Message: "Running pre-hire rehearsal"})
	var reh *Rehearsal
	var act3Err error
	if st.prefetchedRehearsal != nil {
		reh = st.prefetchedRehearsal
	} else {
		reh, act3Err = runAct3Rehearsal(ctx, req, st.identity, st.customSkill, st.materialSummary)
	}
	if act3Err != nil {
		if errors.Is(act3Err, context.Canceled) || ctx.Err() != nil {
			emit(Event{Act: ActRehearsal, Status: StatusCancelled, Progress: 76, ErrorCode: "cancelled"})
			return context.Canceled
		}
		st.degraded = true
		st.degradedReason = append(st.degradedReason, "act3_skipped")
		emit(Event{Act: ActRehearsal, Status: StatusSkipped, Progress: 92, Degraded: true, DegradedReason: "act3_skipped"})
		return nil
	}
	st.rehearsal = reh
	if rule := strings.TrimSpace(reh.ReinforcedRule); rule != "" {
		suffix := "\n\n【岗前演练补强红线】\n- " + rule
		if isEnglishLocale(req.Locale) {
			suffix = "\n\n[Pre-Hire Rehearsal Guardrail]\n- " + rule
		}
		st.identity.Instructions = truncateRunesClean(st.identity.Instructions+suffix, protocol.MaxProfileInstructionsRunes)
	}
	emit(Event{Act: ActRehearsal, Status: StatusCompleted, Progress: 92, Degraded: st.degraded, Rehearsal: st.rehearsal})
	return nil
}
