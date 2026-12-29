package orchestrator

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	workspaceSearchDefaultLimit   = 15
	workspaceSearchMaxLimit       = 30
	workspaceSearchMaxQueryRunes  = 120
	workspaceSearchMaxDocSummaryR = 200
)

type workspaceSearchMessageItem struct {
	MessageID  string `json:"messageId"`
	DBID       int64  `json:"dbId"`
	ThreadID   string `json:"threadId"`
	ThreadName string `json:"threadName"`
	ThreadType string `json:"threadType"`
	Sender     string `json:"sender"`
	Snippet    string `json:"snippet"`
	TS         int64  `json:"ts"`
}

type workspaceSearchDocItem struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	Summary      string `json:"summary"`
	SourceEngine string `json:"sourceEngine"`
	UpdatedAt    int64  `json:"updatedAt"`
}

type workspaceSearchThreadMeta struct {
	Name string
	Type string
}

func parseWorkspaceSearchLimit(raw any) int {
	limit := workspaceSearchDefaultLimit
	switch v := raw.(type) {
	case float64:
		limit = int(v)
	case int:
		limit = v
	case int64:
		limit = int(v)
	}
	if limit <= 0 {
		return workspaceSearchDefaultLimit
	}
	if limit > workspaceSearchMaxLimit {
		return workspaceSearchMaxLimit
	}
	return limit
}

func truncateWorkspaceSearchRunes(raw string, maxRunes int) string {
	s := strings.Join(strings.Fields(strings.TrimSpace(raw)), " ")
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	if maxRunes == 1 {
		return "…"
	}
	return string([]rune(s)[:maxRunes-1]) + "…"
}

func (o *Orchestrator) collectWorkspaceSearchThreads(wsID string) ([]string, map[string]workspaceSearchThreadMeta, map[string]string, string) {
	searchAll := strings.EqualFold(wsID, "all")
	scope, docScope := "", "all"
	if !searchAll {
		scope = storage.NormalizeWorkspaceScope(wsID)
		docScope = scope
	}
	o.mu.Lock()
	defer o.mu.Unlock()

	agentNames := make(map[string]string, len(o.agents))
	for id, ag := range o.agents {
		if ag != nil && strings.TrimSpace(ag.Name) != "" {
			agentNames[id] = strings.TrimSpace(ag.Name)
		}
	}
	threadIDs := make([]string, 0, len(o.threads))
	meta := make(map[string]workspaceSearchThreadMeta, len(o.threads))
	for tid, th := range o.threads {
		if th == nil {
			continue
		}
		thScope := o.resolveThreadWorkspaceScopeLocked(th)
		if thScope == "" || (!searchAll && thScope != scope) {
			continue
		}
		tType := "dm"
		if th.Type == "group" {
			tType = "group"
		}
		tName := strings.TrimSpace(th.Name)
		if tName == "" && tType == "dm" {
			aid := strings.TrimSpace(th.AgentID)
			if aid == "" {
				aid = strings.TrimPrefix(tid, "dm-")
			}
			tName = agentNames[aid]
		}
		if tName == "" {
			tName = tid
		}
		threadIDs = append(threadIDs, tid)
		meta[tid] = workspaceSearchThreadMeta{Name: tName, Type: tType}
	}
	return threadIDs, meta, agentNames, docScope
}

func (o *Orchestrator) handleWorkspaceSearch(env protocol.Envelope) {
	targetClientID := resolveActorClientID(env)
	requestID, _ := env.Body["requestId"].(string)
	requestID = strings.TrimSpace(requestID)
	rawWSID, _ := env.Body["workspaceId"].(string)
	wsID := strings.TrimSpace(rawWSID)
	rawQuery, _ := env.Body["query"].(string)
	query := strings.TrimSpace(rawQuery)

	replyErr := func(errMsg string) {
		o.sendTargetedEnv(targetClientID, "workspace.search.result", "", "", map[string]any{
			"ok": false, "requestId": requestID, "workspaceId": wsID, "query": query,
			"error": errMsg, "messages": []workspaceSearchMessageItem{}, "docs": []workspaceSearchDocItem{},
		})
	}
	if isMemberOrigin(env) {
		replyErr("forbidden")
		return
	}
	if wsID == "" || strings.EqualFold(wsID, "ws_shared") {
		replyErr("invalid workspaceId")
		return
	}
	if query == "" || utf8.RuneCountInString(query) > workspaceSearchMaxQueryRunes {
		replyErr("query must be 1-120 characters")
		return
	}
	if o.store == nil {
		replyErr("store unavailable")
		return
	}

	limit := parseWorkspaceSearchLimit(env.Body["limit"])
	threadIDs, threadMeta, agentNames, docScope := o.collectWorkspaceSearchThreads(wsID)
	rawHits, err := o.store.SearchWorkspaceMessages(threadIDs, query, limit)
	if err != nil {
		replyErr("search failed")
		return
	}
	msgItems := make([]workspaceSearchMessageItem, 0, len(rawHits))
	for _, h := range rawHits {
		tm := threadMeta[h.ThreadID]
		sender := h.Sender
		if sender != "user" && agentNames[sender] != "" {
			sender = agentNames[sender]
		}
		msgItems = append(msgItems, workspaceSearchMessageItem{
			MessageID: fmt.Sprintf("db-%d", h.DBID), DBID: h.DBID, ThreadID: h.ThreadID,
			ThreadName: tm.Name, ThreadType: tm.Type, Sender: sender, Snippet: h.Snippet, TS: h.TS,
		})
	}

	rawDocs, _ := o.store.ListSharedDocs(docScope, query)
	if len(rawDocs) > limit {
		rawDocs = rawDocs[:limit]
	}
	docItems := make([]workspaceSearchDocItem, 0, len(rawDocs))
	for _, d := range rawDocs {
		docItems = append(docItems, workspaceSearchDocItem{
			ID: d.ID, Title: d.Title, Summary: truncateWorkspaceSearchRunes(d.Summary, workspaceSearchMaxDocSummaryR),
			SourceEngine: d.SourceEngine, UpdatedAt: d.UpdatedAt,
		})
	}
	o.sendTargetedEnv(targetClientID, "workspace.search.result", "", "", map[string]any{
		"ok": true, "requestId": requestID, "workspaceId": wsID, "query": query,
		"messages": msgItems, "docs": docItems,
	})
}
