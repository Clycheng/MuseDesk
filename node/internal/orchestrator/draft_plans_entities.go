package orchestrator

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) prepareDraftApprovalEntities(draft *storage.DraftPlanRow, payload DraftPlanPayload, ownerNote string) (*preparedDraftApproval, error) {
	now := time.Now().UnixMilli()
	out := &preparedDraftApproval{
		txInput: storage.DraftApprovalTxInput{
			DraftID:      draft.ID,
			WorkspaceID:  draft.WorkspaceID,
			ExpectedHash: draft.PayloadHash,
			OwnerNote:    ownerNote,
			DecidedAt:    now,
		},
	}
	defaultEng, existingNames := o.snapshotDraftDefaults()
	refToAgentID := o.prepareDraftAgents(out, draft, payload, defaultEng, existingNames, now)
	if err := o.prepareDraftGroups(out, draft, payload, refToAgentID, existingNames, now); err != nil {
		return nil, err
	}
	out.txInput.CreatedGroupID = out.createdGroupID
	return out, nil
}

func (o *Orchestrator) prepareDraftAgents(
	out *preparedDraftApproval,
	draft *storage.DraftPlanRow,
	payload DraftPlanPayload,
	defaultEng protocol.EngineID,
	existingNames map[string]string,
	now int64,
) map[string]string {
	refToAgentID := map[string]string{}
	for _, rawAg := range payload.CreateAgents {
		aid := fmt.Sprintf("a_%d_%d", now, o.seq.Add(1))
		eng := protocol.EngineID(strings.TrimSpace(rawAg.Engine))
		if eng == "" {
			eng = defaultEng
		}
		pm := normalizeAgentPerm(protocol.PermissionMode(rawAg.PermissionMode))
		wsPath := o.resolveWorkspacePath(firstNonEmpty(rawAg.WorkspacePath, payload.WorkspacePath))
		normProfile := protocol.NormalizeAgentProfile(rawAg.Profile)
		profJSON := ""
		if normProfile != nil {
			if b, err := json.Marshal(normProfile); err == nil {
				profJSON = string(b)
			}
		}
		ag := &AgentRecord{
			ID: aid, Name: rawAg.Name, Role: rawAg.Role, Engine: eng,
			WorkspacePath: wsPath, PermissionMode: pm, Status: "idle", Profile: normProfile,
		}
		welcomeText := fmt.Sprintf("你好，我是%s（%s）。已按拍板草案就位。", rawAg.Name, rawAg.Role)
		dmID := "dm-" + aid
		dmMsg := MessageRecord{From: aid, Engine: eng, Text: welcomeText, TS: now}
		dmThread := &ThreadRecord{
			ID: dmID, Type: "dm", Name: rawAg.Name, AgentID: aid,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: wsPath,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
			Messages: []MessageRecord{dmMsg},
		}
		out.memAgents = append(out.memAgents, ag)
		out.memThreads = append(out.memThreads, dmThread)
		out.txInput.Agents = append(out.txInput.Agents, storage.AgentRow{
			ID: aid, Name: ag.Name, Role: ag.Role, Engine: string(ag.Engine),
			WorkspacePath: ag.WorkspacePath, PermissionMode: string(ag.PermissionMode),
			Status: ag.Status, ProfileJSON: profJSON, TrustedRelayTargetsJSON: "[]",
		})
		out.txInput.Threads = append(out.txInput.Threads, storage.ThreadRow{
			ID: dmID, Type: "dm", Name: ag.Name, AgentID: aid,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: wsPath,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
		})
		out.txInput.Messages = append(out.txInput.Messages, storage.MessageRow{
			ThreadID: dmID, From: aid, Engine: string(eng), Text: welcomeText, TS: now,
		})
		out.createdAgents = append(out.createdAgents, protocol.AdminCreatedAgentRef{
			ClientRef: rawAg.ClientRef, AgentID: aid, ThreadID: dmID, Name: ag.Name, Role: ag.Role,
		})
		existingNames[aid] = ag.Name
		if ref := strings.TrimSpace(rawAg.ClientRef); ref != "" {
			refToAgentID[ref] = aid
		}
	}
	return refToAgentID
}

func (o *Orchestrator) prepareDraftGroups(
	out *preparedDraftApproval,
	draft *storage.DraftPlanRow,
	payload DraftPlanPayload,
	refToAgentID, existingNames map[string]string,
	now int64,
) error {
	resolveRef := func(ref string) string {
		ref = strings.TrimSpace(ref)
		if id, ok := refToAgentID[ref]; ok {
			return id
		}
		return ref
	}
	for _, rawGrp := range payload.CreateGroups {
		memberIDs := make([]string, 0, len(rawGrp.MemberRefs))
		seen := map[string]bool{}
		for _, r := range rawGrp.MemberRefs {
			id := resolveRef(r)
			if id != "" && !seen[id] {
				seen[id] = true
				memberIDs = append(memberIDs, id)
			}
		}
		if len(memberIDs) < 2 {
			return fmt.Errorf("group %q has fewer than 2 valid members", rawGrp.Name)
		}
		leadID := resolveRef(rawGrp.LeadRef)
		if leadID == "" || !seen[leadID] {
			leadID = memberIDs[0]
		}
		gWS := o.resolveWorkspacePath(firstNonEmpty(rawGrp.WorkspacePath, payload.WorkspacePath))
		runMode, rmErr := resolveCreateGroupRunMode(rawGrp)
		if rmErr != nil {
			return rmErr
		}
		gid := fmt.Sprintf("g_%d_%d", now, o.seq.Add(1))
		leadName := firstNonEmpty(existingNames[leadID], leadID)
		sysText := fmt.Sprintf("群聊已按拍板草案自动组建，%s 担任组长。", leadName)
		sysMsg := MessageRecord{From: "system", Text: sysText, TS: now}

		grpThread := &ThreadRecord{
			ID: gid, Type: "group", Name: rawGrp.Name, Members: memberIDs, LeadAgentID: leadID,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: gWS,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
			RunMode: runMode, RunStatus: storage.RunStatusIdle,
			Messages: []MessageRecord{sysMsg},
		}
		out.memThreads = append(out.memThreads, grpThread)
		out.txInput.Threads = append(out.txInput.Threads, storage.ThreadRow{
			ID: gid, Type: "group", Name: rawGrp.Name, Members: memberIDs, LeadAgentID: leadID,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: gWS,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
		})
		// Persist resolved run_mode in thread_runs inside the SAME atomic approval transaction.
		out.txInput.ThreadRuns = append(out.txInput.ThreadRuns, storage.ThreadRunRow{
			ThreadID:        gid,
			WorkspaceID:     draft.WorkspaceID,
			RunMode:         runMode,
			Status:          storage.RunStatusIdle,
			StallTimeoutSec: storage.DefaultStallTimeoutSec,
			UpdatedAt:       now,
		})
		out.txInput.Messages = append(out.txInput.Messages, storage.MessageRow{
			ThreadID: gid, From: "system", Text: sysText, TS: now,
		})
		taskID := fmt.Sprintf("task_%d_%d", now, o.seq.Add(1))
		out.txInput.TaskRuns = append(out.txInput.TaskRuns, storage.TaskRunRow{
			ID: taskID, WorkspaceID: draft.WorkspaceID, ThreadID: gid,
			Title: draft.Title, Stage: "kickoff", OwnerAgentID: leadID,
			Status: storage.TaskStatusQueued, MaxBounces: storage.DefaultTaskMaxBounces,
			Summary: payload.Summary, UpdatedAt: now, CreatedAt: now,
		})
		out.createdTaskIDs = append(out.createdTaskIDs, taskID)
		out.createdGroups = append(out.createdGroups, protocol.AdminCreatedGroupRef{
			ThreadID: gid, Name: rawGrp.Name, MemberCount: len(memberIDs),
		})
		if out.createdGroupID == "" {
			out.createdGroupID = gid
		}
	}
	return nil
}
