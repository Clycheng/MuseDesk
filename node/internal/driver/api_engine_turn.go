package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const apiToolsDegradedNotice = "当前模型不支持工具调用，已自动切换为纯对话模式，对话将继续；你也可在引擎设置中关闭「本机工作区工具」。"

func formatToolStepLimitPrompt() string {
	return fmt.Sprintf("[System: Maximum tool calling limit (%d steps) reached. Summarize your findings and answer the user directly without calling any more tools.]", apiMaxToolSteps)
}

func (s *apiSession) buildActiveTurnTools(isAnthropic bool) ([]map[string]any, []map[string]any) {
	s.mu.Lock()
	activeUseTools := s.cfg.ToolsEnabled() && !s.toolsDegraded
	s.mu.Unlock()
	if !activeUseTools {
		return nil, nil
	}
	perm := s.opts.Permission
	if perm == "" {
		perm = protocol.PermissionAuto
	}
	hasRelay := s.opts.RelayListTargets != nil && s.opts.RelaySendMessage != nil
	hasWorkflow := s.opts.WorkflowUpdate != nil
	hasAdmin := s.opts.AdminAuthorized != nil && s.opts.AdminAuthorized() && s.opts.AdminListResources != nil && s.opts.AdminApplyPlan != nil
	defs := filterSessionToolDefs(s.opts, builtinAPIToolDefs(perm, hasRelay, hasWorkflow, hasAdmin))
	if len(defs) == 0 {
		return nil, nil
	}
	if isAnthropic {
		return nil, anthropicToolsPayload(defs)
	}
	return openAIToolsPayload(defs), nil
}

// maybeDegradeUnsupportedTools handles automatic degradation on explicit HTTP 400/422 tools-unsupported responses.
func (s *apiSession) maybeDegradeUnsupportedTools(turnID string, step apiStepResult, hasTools bool) bool {
	if step.Err == nil || !hasTools || !isToolsUnsupportedError(step.HTTPStatus, step.RawErrBody) {
		return false
	}
	shouldNotice := false
	s.mu.Lock()
	s.toolsDegraded = true
	if !s.degradeNoticed {
		s.degradeNoticed = true
		shouldNotice = true
	}
	s.mu.Unlock()
	if shouldNotice {
		s.emit(protocol.AgentEvent{
			Kind:    "system.notice",
			TurnID:  turnID,
			Engine:  protocol.EngineID(s.cfg.ID),
			Message: apiToolsDegradedNotice,
		})
	}
	return true
}

func (s *apiSession) appendAnthropicToolRound(ctx context.Context, turnID string, workingMsgs []map[string]any, step apiStepResult, reachedStepLimit bool) ([]map[string]any, error) {
	assistantBlocks := make([]map[string]any, 0, len(step.ToolCalls)+1)
	if strings.TrimSpace(step.Text) != "" {
		assistantBlocks = append(assistantBlocks, map[string]any{"type": "text", "text": step.Text})
	}
	for _, tc := range step.ToolCalls {
		inputObj := map[string]any{}
		if err := json.Unmarshal([]byte(tc.Arguments), &inputObj); err != nil || inputObj == nil {
			inputObj = map[string]any{}
		}
		assistantBlocks = append(assistantBlocks, map[string]any{
			"type": "tool_use", "id": tc.ID, "name": tc.Name, "input": inputObj,
		})
	}
	workingMsgs = append(workingMsgs, map[string]any{"role": "assistant", "content": assistantBlocks})

	// Anthropic requires ALL tool_result blocks for this assistant turn in a SINGLE user message.
	resultBlocks := make([]map[string]any, 0, len(step.ToolCalls)+1)
	for _, tc := range step.ToolCalls {
		if ctx.Err() != nil {
			return workingMsgs, ctx.Err()
		}
		out, ok := s.executeToolCall(ctx, turnID, tc)
		if ctx.Err() != nil {
			return workingMsgs, ctx.Err()
		}
		block := map[string]any{"type": "tool_result", "tool_use_id": tc.ID, "content": out}
		if !ok {
			block["is_error"] = true
		}
		resultBlocks = append(resultBlocks, block)
	}
	if reachedStepLimit {
		resultBlocks = append(resultBlocks, map[string]any{"type": "text", "text": formatToolStepLimitPrompt()})
	}
	return append(workingMsgs, map[string]any{"role": "user", "content": resultBlocks}), nil
}

func (s *apiSession) appendOpenAIToolRound(ctx context.Context, turnID string, workingMsgs []map[string]any, step apiStepResult, reachedStepLimit bool) ([]map[string]any, error) {
	tcPayload := make([]map[string]any, 0, len(step.ToolCalls))
	for _, tc := range step.ToolCalls {
		tcPayload = append(tcPayload, map[string]any{
			"id":       tc.ID,
			"type":     "function",
			"function": map[string]any{"name": tc.Name, "arguments": tc.Arguments},
		})
	}
	assistantMsg := map[string]any{"role": "assistant", "tool_calls": tcPayload, "content": nil}
	if step.Text != "" {
		assistantMsg["content"] = step.Text
	}
	workingMsgs = append(workingMsgs, assistantMsg)

	for _, tc := range step.ToolCalls {
		if ctx.Err() != nil {
			return workingMsgs, ctx.Err()
		}
		out, _ := s.executeToolCall(ctx, turnID, tc)
		if ctx.Err() != nil {
			return workingMsgs, ctx.Err()
		}
		workingMsgs = append(workingMsgs, map[string]any{
			"role": "tool", "tool_call_id": tc.ID, "name": tc.Name, "content": out,
		})
	}
	if reachedStepLimit {
		workingMsgs = append(workingMsgs, map[string]any{"role": "user", "content": formatToolStepLimitPrompt()})
	}
	return workingMsgs, nil
}

func accumulateStepUsage(step apiStepResult, lastInTok, totalOutTok, lastTotalTok *int, replyBuf *strings.Builder) {
	if step.InputTokens > 0 {
		*lastInTok = step.InputTokens
	}
	if step.OutputTokens > 0 {
		*totalOutTok += step.OutputTokens
	}
	if step.TotalTokens > 0 {
		*lastTotalTok = step.TotalTokens
	} else if step.InputTokens > 0 || step.OutputTokens > 0 {
		*lastTotalTok = step.InputTokens + step.OutputTokens
	}
	if step.Text != "" {
		replyBuf.WriteString(step.Text)
	}
}

func (s *apiSession) executeTurnStep(ctx context.Context, turnID string, isAnthropic, finalWrapUp bool, workingMsgs []map[string]any) (apiStepResult, bool) {
	var openAITools, anthropicTools []map[string]any
	if !finalWrapUp {
		openAITools, anthropicTools = s.buildActiveTurnTools(isAnthropic)
	}
	var step apiStepResult
	if isAnthropic {
		step = s.streamAnthropicStep(ctx, turnID, workingMsgs, anthropicTools)
	} else {
		step = s.streamOpenAIStep(ctx, turnID, workingMsgs, openAITools)
	}
	return step, len(openAITools) > 0 || len(anthropicTools) > 0
}

func (s *apiSession) runTurnLoop(ctx context.Context, turnID string, snapshot []apiChatMessage) (string, int, int, int, error) {
	isAnthropic := s.cfg.Kind == protocol.EngineKindAPIAnthropic
	workingMsgs := buildOpenAIMessages(s.systemPrompt, snapshot)
	if isAnthropic {
		workingMsgs = buildAnthropicMessages(snapshot)
	}

	var replyBuf strings.Builder
	var lastInTok, totalOutTok, lastTotalTok int
	toolSteps := 0
	finalWrapUp := false

	for {
		if ctx.Err() != nil {
			return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, ctx.Err()
		}
		step, hadTools := s.executeTurnStep(ctx, turnID, isAnthropic, finalWrapUp, workingMsgs)
		if s.maybeDegradeUnsupportedTools(turnID, step, hadTools) {
			continue
		}
		if step.Err != nil {
			if codedErr, ok := parseCloudQuotaHTTP402(step.HTTPStatus, step.RawErrBody); ok {
				return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, codedErr
			}
			return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, step.Err
		}

		accumulateStepUsage(step, &lastInTok, &totalOutTok, &lastTotalTok, &replyBuf)
		if len(step.ToolCalls) == 0 || finalWrapUp {
			return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, nil
		}

		toolSteps++
		reachedStepLimit := toolSteps >= apiMaxToolSteps
		var err error
		if isAnthropic {
			workingMsgs, err = s.appendAnthropicToolRound(ctx, turnID, workingMsgs, step, reachedStepLimit)
		} else {
			workingMsgs, err = s.appendOpenAIToolRound(ctx, turnID, workingMsgs, step, reachedStepLimit)
		}
		if err != nil {
			return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, err
		}
		if reachedStepLimit {
			finalWrapUp = true
		}
	}
}
