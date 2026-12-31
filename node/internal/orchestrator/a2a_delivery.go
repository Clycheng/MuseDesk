package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type a2aSendInput struct {
	callerThreadID string
	callerAgentID  string
	targetThreadID string
	content        string
	mode           protocol.RelayMode
	key            string
}

type a2aDeliveryOutcome struct {
	targetName        string
	targetRecipients  []string
	updatedCallerSnap *AgentRecord
	receipt           protocol.RelayReceipt
	msgID             string
	now               int64
	meta              *protocol.RelayMeta
}

func a2aBlockedResult(in a2aSendInput, status, targetName string, hop int, corrID, msg string) *A2ASendResult {
	return &A2ASendResult{
		OK:             false,
		Status:         status,
		TargetThreadID: in.targetThreadID,
		TargetName:     targetName,
		Mode:           string(in.mode),
		HopCount:       hop,
		CorrelationID:  corrID,
		Message:        msg,
	}
}

func (o *Orchestrator) commitA2ADeliveryLocked(in a2aSendInput, prep *a2aSendPrepared, reqMentionIDs, cleanArtifacts []string, shouldTrust bool) (*a2aDeliveryOutcome, *A2ASendResult) {
	nextHop := prep.turnHop + 1
	now := time.Now().UnixMilli()
	msgID := fmt.Sprintf("rmsg_%d_%s", now, randomHexToken(4))
	meta := &protocol.RelayMeta{
		FromAgentID: in.callerAgentID, FromAgentName: prep.callerAgentName, FromThreadID: in.callerThreadID,
		Mode: in.mode, HopCount: nextHop, CorrelationID: prep.corrID, ArtifactPaths: cleanArtifacts,
	}
	targetMsg := MessageRecord{From: "relay", Text: in.content, RelayMeta: meta, TS: now}
	relayMetaJSON := ""
	if b, err := json.Marshal(meta); err == nil {
		relayMetaJSON = string(b)
	}

	targetName := prep.targetName
	liveTarget, okLiveTarget := o.threads[in.targetThreadID]
	if !okLiveTarget || liveTarget == nil {
		return nil, a2aBlockedResult(in, "error", targetName, prep.turnHop, prep.corrID, "target thread no longer exists")
	}
	if liveTarget.Type == "dm" && strings.TrimSpace(liveTarget.Name) == "" {
		if ta, ok := o.agents[liveTarget.AgentID]; ok && ta != nil && strings.TrimSpace(ta.Name) != "" {
			targetName = ta.Name
		}
	} else if strings.TrimSpace(liveTarget.Name) != "" {
		targetName = liveTarget.Name
	}
	liveRecipients, liveMentionNames, liveRecipErr := o.resolveA2ATargetRecipientsLocked(liveTarget, reqMentionIDs, targetName)
	if liveRecipErr != "" {
		return nil, a2aBlockedResult(in, "error", targetName, prep.turnHop, prep.corrID, "target thread no longer exists: "+liveRecipErr)
	}

	o.appendA2ATargetMessageLocked(liveTarget, targetMsg, relayMetaJSON)

	var updatedCallerSnap *AgentRecord
	if shouldTrust {
		updatedCallerSnap = o.applyA2ATrustedPartnerLocked(in.callerAgentID, in.targetThreadID)
	}

	receipt := protocol.RelayReceipt{
		ID: fmt.Sprintf("rcpt_%d_%s", now, randomHexToken(4)), TargetThreadID: in.targetThreadID,
		TargetName: targetName, TargetType: prep.targetType, Mode: in.mode, HopCount: nextHop,
		CorrelationID: prep.corrID, Summary: compactRelaySummary(in.content, 160),
		ArtifactCount: len(cleanArtifacts), MentionNames: liveMentionNames, CreatedAt: now,
	}
	if cur, ok := o.activeTurns[in.key]; ok && cur == prep.turn {
		cur.Receipts = append(cur.Receipts, receipt)
	}
	if snap, ok := o.liveTurns[in.callerThreadID]; ok && snap != nil && snap.AgentID == in.callerAgentID {
		snap.RelayReceipts = append(snap.RelayReceipts, receipt)
	}
	return &a2aDeliveryOutcome{
		targetName: targetName, targetRecipients: liveRecipients, updatedCallerSnap: updatedCallerSnap,
		receipt: receipt, msgID: msgID, now: now, meta: meta,
	}, nil
}

func (o *Orchestrator) appendA2ATargetMessageLocked(liveTarget *ThreadRecord, targetMsg MessageRecord, relayMetaJSON string) {
	if o.store != nil {
		if id, err := o.store.AppendMessageWithID(storage.MessageRow{
			ThreadID: liveTarget.ID, From: targetMsg.From, Text: targetMsg.Text,
			AttachmentsJSON: "[]", CitationsJSON: "[]", RelayMetaJSON: relayMetaJSON,
			RelayReceiptsJSON: "[]", TS: targetMsg.TS,
		}); err == nil && id > 0 {
			targetMsg.ID = id
		}
	}
	liveTarget.Messages = append(liveTarget.Messages, targetMsg)
	jsonlPath := filepath.Join(o.dataDir, "threads", liveTarget.ID+".jsonl")
	if f, err := os.OpenFile(jsonlPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		if b, err := json.Marshal(targetMsg); err == nil {
			_, _ = f.Write(append(b, '\n'))
		}
		_ = f.Close()
	}
}

func (o *Orchestrator) applyA2ATrustedPartnerLocked(callerAgentID, targetThreadID string) *AgentRecord {
	ca, ok := o.agents[callerAgentID]
	if !ok || ca == nil || ca.PermissionMode == protocol.PermissionReadOnly {
		return nil
	}
	nextTrusted := normalizeTrustedRelayTargets(callerAgentID, append(append([]string(nil), ca.TrustedRelayTargets...), targetThreadID))
	if stringSlicesEqual(ca.TrustedRelayTargets, nextTrusted) {
		return nil
	}
	ca.TrustedRelayTargets = nextTrusted
	o.persistAgentLocked(ca)
	snap := *ca
	snap.Profile = protocol.CloneAgentProfile(ca.Profile)
	snap.TrustedRelayTargets = append([]string(nil), ca.TrustedRelayTargets...)
	return &snap
}

func (o *Orchestrator) broadcastA2ADeliveryEvents(in a2aSendInput, out *a2aDeliveryOutcome) {
	o.MarkSyncDirty()
	if out.updatedCallerSnap != nil {
		o.sendEnv("agent.updated", "dm-"+in.callerAgentID, in.callerAgentID, map[string]any{"agent": out.updatedCallerSnap})
	}
	o.sendEnv("agent.event", in.targetThreadID, "", map[string]any{
		"kind": "relay.message",
		"message": map[string]any{
			"id": out.msgID, "from": "relay", "text": in.content, "ts": out.now, "relayMeta": out.meta,
		},
	})
	o.sendEnv("agent.event", in.callerThreadID, in.callerAgentID, map[string]any{
		"kind": "relay.receipt", "receipt": out.receipt,
	})
}

func (o *Orchestrator) dispatchA2ARelayedTurnAsync(in a2aSendInput, prep *a2aSendPrepared, out *a2aDeliveryOutcome, cleanArtifacts []string) {
	nextHop := prep.turnHop + 1
	relayedPrompt := buildRelayedTargetPrompt(prep.callerAgentName, in.mode, nextHop, in.content, cleanArtifacts)
	relayMeta := a2aTurnMeta{
		HopCount: nextHop, ChainMinPerm: prep.policyDec.ChainMinPerm, CorrelationID: prep.corrID,
		TriggerMode: string(in.mode), VisitedThreads: prep.nextVisited,
		VoiceOrigin: prep.turnVoiceOrigin, MemberOrigin: prep.turnMemberOrigin,
	}
	o.mu.Lock()
	if !o.closed {
		o.bgWG.Add(1)
		go func() {
			defer o.bgWG.Done()
			o.runRelayedTurn(in.targetThreadID, out.targetRecipients, relayedPrompt, relayMeta)
		}()
	}
	o.mu.Unlock()
}

func (o *Orchestrator) runRelayedTurn(targetThreadID string, recipients []string, prompt string, meta a2aTurnMeta) {
	if strings.TrimSpace(targetThreadID) == "" || len(recipients) == 0 {
		return
	}
	thMu := o.getThreadTurnMutex(targetThreadID)
	thMu.Lock()
	defer thMu.Unlock()

	o.mu.Lock()
	if o.closed {
		o.mu.Unlock()
		return
	}
	baseCtx := o.baseCtx
	if baseCtx == nil {
		baseCtx = context.Background()
	}
	o.mu.Unlock()

	turnCtx, cancel := context.WithCancel(baseCtx)
	o.mu.Lock()
	o.turnCancels[targetThreadID] = cancel
	o.mu.Unlock()
	defer func() {
		cancel()
		o.mu.Lock()
		delete(o.turnCancels, targetThreadID)
		o.mu.Unlock()
	}()
	o.dispatchChainWithMeta(turnCtx, targetThreadID, prompt, recipients, 0, nil, nil, meta)
}
