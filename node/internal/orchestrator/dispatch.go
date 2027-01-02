package orchestrator

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) HandleUserMessage(ctx context.Context, threadID, text string) {
	o.HandleUserMessageWithOptions(ctx, threadID, text, SendOptions{})
}

func (o *Orchestrator) getThreadTurnMutex(threadID string) *sync.Mutex {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.threadTurnMu == nil {
		o.threadTurnMu = map[string]*sync.Mutex{}
	}
	m, ok := o.threadTurnMu[threadID]
	if !ok {
		m = &sync.Mutex{}
		o.threadTurnMu[threadID] = m
	}
	return m
}

func (o *Orchestrator) HandleUserMessageWithOptions(ctx context.Context, threadID, text string, opts SendOptions) {
	o.clearUserStoppedLatch(threadID)
	o.markStartupRecoveryHandled(threadID)
	o.cancelBrokenChainTimer(threadID)
	o.cancelAutopilotCooldown(threadID, true)
	// Serialize turns strictly per thread (FIFO) so concurrent user follow-ups never
	// race on the same EngineSession event channel, never fuse two turns into one bubble,
	// and always persist [User1 -> Agent1 -> User2 -> Agent2] in exact order.
	thMu := o.getThreadTurnMutex(threadID)
	thMu.Lock()
	defer thMu.Unlock()

	o.mu.Lock()
	clearedCP := o.clearRelayCheckpointLocked(o.threads[threadID])
	o.mu.Unlock()
	if clearedCP {
		o.broadcastRelayCheckpointUpdated(threadID, nil)
	}

	savedAtts, promptAtts := o.persistIncomingAttachments(opts.Attachments)
	displayText := strings.TrimSpace(text)
	if displayText == "" && len(savedAtts) > 0 {
		displayText = "请查看我发送的截图/附件并处理。"
	}
	o.appendMessage(threadID, MessageRecord{
		From:         "user",
		Text:         displayText,
		Attachments:  savedAtts,
		SenderUserID: opts.SenderUserID,
		SenderName:   opts.SenderName,
		SenderRole:   opts.SenderRole,
		TS:           time.Now().UnixMilli(),
	})
	promptText := displayText
	if opts.MemberOrigin || strings.EqualFold(opts.SenderRole, protocol.ActorRoleMember) {
		promptText = protocol.FormatMemberPromptText(opts.SenderName, displayText)
	}
	recipients := o.ResolveRecipients(threadID, displayText)
	turnCtx, cancel := context.WithCancel(ctx)
	cancelGen := o.setTurnCancel(threadID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(threadID, cancelGen)
	}()
	o.dispatchChainWithMeta(turnCtx, threadID, promptText, recipients, 0, promptAtts, opts.CitedSessionIDs, a2aTurnMeta{TriggerMode: "user", VoiceOrigin: opts.VoiceOrigin || hasVoiceSafetyPrefix(displayText), MemberOrigin: opts.MemberOrigin || strings.EqualFold(opts.SenderRole, protocol.ActorRoleMember)})
}

type relayStep struct {
	prompt          string
	agentID         string
	hop             int
	chainMinPerm    protocol.PermissionMode
	attachments     []driver.PromptAttachment
	citedSessionIDs []string
}

func hasCompletionMarker(replyText string) bool {
	cleaned := fencedCodeBlockRe.ReplaceAllString(replyText, " ")
	cleaned = strings.ReplaceAll(cleaned, "`"+groupCompleteMarker+"`", " ")
	return strings.Contains(cleaned, groupCompleteMarker)
}

func (o *Orchestrator) dispatchChain(ctx context.Context, threadID, prompt string, agentIDs []string, hop int, attachments []driver.PromptAttachment, citedSessionIDs []string) {
	o.dispatchChainWithMeta(ctx, threadID, prompt, agentIDs, hop, attachments, citedSessionIDs, a2aTurnMeta{TriggerMode: "user"})
}

func (o *Orchestrator) dispatchChainWithMeta(ctx context.Context, threadID, prompt string, agentIDs []string, hop int, attachments []driver.PromptAttachment, citedSessionIDs []string, meta a2aTurnMeta) {
	queue := o.prepareDispatchQueue(threadID, prompt, agentIDs, hop, attachments, citedSessionIDs, meta)
	o.dispatchChainWithCheckpoint(ctx, threadID, queue, 0, -1, nil, meta)
}

func threadSyncKey(threadType, agentID string, engineID protocol.EngineID, accountID ...string) string {
	acctSuffix := ""
	if len(accountID) > 0 && accountID[0] != "" && accountID[0] != DefaultAccountID {
		acctSuffix = ":" + accountID[0]
	}
	if threadType == "group" {
		return agentID + ":" + string(engineID) + acctSuffix
	}
	return string(engineID) + acctSuffix
}

func (o *Orchestrator) runAgentTurn(ctx context.Context, threadID, agentID, prompt string, attachments []driver.PromptAttachment, citedSessionIDs []string) string {
	return o.runAgentTurnWithMeta(ctx, threadID, agentID, prompt, attachments, citedSessionIDs, a2aTurnMeta{TriggerMode: "user"})
}

func (o *Orchestrator) ensureTurnWorkspace(threadID, agentID, wsPath, wsID string) (string, string) {
	validWS, fellBack := o.ensureValidWorkspacePath(wsPath)
	if !fellBack && strings.TrimSpace(wsPath) != "" {
		return wsPath, wsID
	}
	oldWS := strings.TrimSpace(wsPath)
	wsPath = validWS
	wsID = o.lookupWorkspaceID(wsPath)
	o.mu.Lock()
	if th, exists := o.threads[threadID]; exists && th != nil {
		th.WorkspacePath = wsPath
		th.WorkspaceID = wsID
		o.persistThreadLocked(th)
	}
	if ag, exists := o.agents[agentID]; exists && ag != nil && (strings.TrimSpace(ag.WorkspacePath) == "" || !isExistingDir(ag.WorkspacePath)) {
		ag.WorkspacePath = wsPath
		o.persistAgentLocked(ag)
	}
	o.mu.Unlock()
	if fellBack && oldWS != "" {
		notice := fmt.Sprintf("原工作目录不存在（%s），已自动切换至默认工作区继续执行。", oldWS)
		o.appendMessage(threadID, MessageRecord{From: "system", Text: notice, TS: time.Now().UnixMilli()})
		o.sendEnv("agent.event", threadID, "", map[string]any{"kind": "system.notice", "message": notice})
	}
	return wsPath, wsID
}

func (o *Orchestrator) selectTurnAccount(threadID string, engineID protocol.EngineID, curDefaultQuota *protocol.EngineQuota) AccountProfile {
	activeAcct := defaultProfileFor(engineID)
	if o.accounts == nil || !protocol.IsBuiltinEngineID(engineID) {
		return activeAcct
	}
	if fromAcct, rotatedTo := o.accounts.pickAutoRotateCandidate(engineID, curDefaultQuota); rotatedTo != nil {
		o.evictSessionsForEngine(engineID)
		notice := fmt.Sprintf("🔁 %s「%s」额度已满，已自动轮换至同引擎「%s」继续执行（上下文已无缝衔接）。", engineDisplayCN(string(engineID)), fromAcct.Name, rotatedTo.Name)
		o.appendMessage(threadID, MessageRecord{From: "system", Text: notice, TS: time.Now().UnixMilli()})
		o.sendEnv("agent.event", threadID, "", map[string]any{"kind": "system.notice", "message": notice})
		o.broadcastAccountsState()
		return *rotatedTo
	}
	return o.accounts.activeProfile(engineID)
}

func (o *Orchestrator) acquireWorkspaceWriteLease(ctx context.Context, threadID, agentID, wsPath string) (func(), bool) {
	waitedForLease := false
	leaseCallID := ""
	dirBase := filepath.Base(filepath.Clean(wsPath))
	for {
		if err := o.leases.Acquire(wsPath, agentID); err == nil {
			break
		}
		if !waitedForLease {
			waitedForLease = true
			leaseCallID = fmt.Sprintf("lease_%d", time.Now().UnixNano())
			holder := o.leaseHolderLabel(wsPath)
			summary := fmt.Sprintf("等待「%s」释放目录 %s 的写入租约，避免并发改花文件…", holder, dirBase)
			if holder == "" {
				summary = fmt.Sprintf("等待目录 %s 的写入租约释放，避免并发改花文件…", dirBase)
			}
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind": "tool.started", "callId": leaseCallID, "name": "workspace.lease", "summary": summary,
			})
		}
		select {
		case <-ctx.Done():
			if waitedForLease {
				o.sendEnv("agent.event", threadID, agentID, map[string]any{
					"kind": "tool.completed", "callId": leaseCallID, "name": "workspace.lease",
					"summary": fmt.Sprintf("已取消等待目录 %s 的写入租约", dirBase), "ok": false,
				})
			}
			return nil, false
		case <-time.After(300 * time.Millisecond):
		}
	}
	if waitedForLease {
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind": "tool.completed", "callId": leaseCallID, "name": "workspace.lease",
			"summary": fmt.Sprintf("已获取目录 %s 的写入租约", dirBase), "ok": true,
		})
	}
	return func() { o.leases.Release(wsPath, agentID) }, true
}
