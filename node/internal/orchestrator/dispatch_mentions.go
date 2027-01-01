package orchestrator

import (
	"sort"
	"strings"
)

func stripCodeForMention(raw string) string {
	if raw == "" || (!strings.ContainsRune(raw, '`') && !strings.ContainsRune(raw, '~')) {
		return raw
	}
	lines := strings.Split(raw, "\n")
	var fenceChar byte
	fenceLen := 0
	for i, line := range lines {
		trimmed := strings.TrimLeft(line, " \t")
		if fenceLen > 0 {
			if n := countLeadingChar(trimmed, fenceChar); n >= fenceLen && strings.TrimSpace(trimmed[n:]) == "" {
				fenceLen = 0
			}
			lines[i] = strings.Repeat(" ", len(line))
			continue
		}
		for _, ch := range [2]byte{'`', '~'} {
			if n := countLeadingChar(trimmed, ch); n >= 3 {
				fenceChar, fenceLen = ch, n
				lines[i] = strings.Repeat(" ", len(line))
				break
			}
		}
	}
	return stripInlineCodeSpans(strings.Join(lines, "\n"))
}

func isEmailLocalByte(b byte) bool {
	return isMentionWordByte(b) || b == '.' || b == '%' || b == '+' || b == '-'
}

func isBroadcastAllTrailingWordByte(b byte) bool {
	return isMentionWordByte(b) || b == '.' || b == '-'
}

// hasBroadcastAllMention reports whether a user message explicitly invokes a group-wide
// broadcast (@全体成员, @所有人, or word-bounded @All) outside fenced/inline code.
func hasBroadcastAllMention(text string) bool {
	cleaned := stripCodeForMention(text)
	if !strings.ContainsRune(cleaned, '@') {
		return false
	}
	for i := 0; i < len(cleaned); i++ {
		if cleaned[i] != '@' || (i > 0 && isEmailLocalByte(cleaned[i-1])) {
			continue
		}
		rest := cleaned[i+1:]
		if strings.HasPrefix(rest, "全体成员") || strings.HasPrefix(rest, "所有人") {
			return true
		}
		if len(rest) >= 3 && strings.EqualFold(rest[:3], "all") && (len(rest) == 3 || !isBroadcastAllTrailingWordByte(rest[3])) {
			return true
		}
	}
	return false
}

type mentionCandidate struct {
	id    string
	name  string
	order int
}

func collectMentionCandidates(members []string, agents map[string]*AgentRecord) []mentionCandidate {
	seen := make(map[string]struct{}, len(members))
	cands := make([]mentionCandidate, 0, len(members))
	for idx, mid := range members {
		if _, dup := seen[mid]; dup {
			continue
		}
		a := agents[mid]
		if a == nil {
			continue
		}
		name := strings.TrimSpace(a.Name)
		if name == "" {
			continue
		}
		seen[mid] = struct{}{}
		cands = append(cands, mentionCandidate{id: mid, name: name, order: idx})
	}
	sort.Slice(cands, func(i, j int) bool {
		if len(cands[i].name) != len(cands[j].name) {
			return len(cands[i].name) > len(cands[j].name)
		}
		return cands[i].order < cands[j].order
	})
	return cands
}

func markSpanIfFree(consumed []bool, start, end int) bool {
	for k := start; k < end && k < len(consumed); k++ {
		if consumed[k] {
			return false
		}
	}
	for k := start; k < end && k < len(consumed); k++ {
		consumed[k] = true
	}
	return true
}

func consumeMemberMentions(cleaned, name string, consumed []bool) bool {
	needle := "@" + name
	endsWithASCIIWord := isMentionWordByte(name[len(name)-1])
	found := false
	for offset := 0; offset < len(cleaned); {
		rel := strings.Index(cleaned[offset:], needle)
		if rel < 0 {
			break
		}
		idx := offset + rel
		offset = idx + 1
		end := idx + len(needle)
		if idx > 0 && isEmailLocalByte(cleaned[idx-1]) {
			continue
		}
		if endsWithASCIIWord && end < len(cleaned) && isMentionWordByte(cleaned[end]) {
			continue
		}
		if markSpanIfFree(consumed, idx, end) {
			found = true
		}
	}
	return found
}

func matchUserMentionedMembers(text string, members []string, agents map[string]*AgentRecord) []string {
	cleaned := stripCodeForMention(text)
	if !strings.ContainsRune(cleaned, '@') {
		return nil
	}
	cands := collectMentionCandidates(members, agents)
	consumed := make([]bool, len(cleaned))
	matched := make(map[string]bool, len(cands))
	for _, c := range cands {
		if consumeMemberMentions(cleaned, c.name, consumed) {
			matched[c.id] = true
		}
	}
	if len(matched) == 0 {
		return nil
	}
	seenOut := make(map[string]struct{}, len(matched))
	out := make([]string, 0, len(matched))
	for _, mid := range members {
		if !matched[mid] {
			continue
		}
		if _, dup := seenOut[mid]; dup {
			continue
		}
		seenOut[mid] = struct{}{}
		out = append(out, mid)
	}
	return out
}

func (o *Orchestrator) collectLiveMembersLocked(members []string) []string {
	all := make([]string, 0, len(members))
	seen := make(map[string]struct{}, len(members))
	for _, mid := range members {
		if _, dup := seen[mid]; dup {
			continue
		}
		if a, exists := o.agents[mid]; !exists || a == nil {
			continue
		}
		seen[mid] = struct{}{}
		all = append(all, mid)
	}
	return all
}

// ResolveRecipients determines which agents should answer a message in a thread.
func (o *Orchestrator) ResolveRecipients(threadID, text string) []string {
	o.mu.Lock()
	defer o.mu.Unlock()
	t, ok := o.threads[threadID]
	if !ok || t == nil {
		return nil
	}
	if t.Type == "dm" {
		if t.AgentID != "" {
			return []string{t.AgentID}
		}
		return nil
	}
	if hasBroadcastAllMention(text) {
		if all := o.collectLiveMembersLocked(t.Members); len(all) > 0 {
			return all
		}
	}
	if mentioned := matchUserMentionedMembers(text, t.Members, o.agents); len(mentioned) > 0 {
		return mentioned
	}
	if t.LeadAgentID != "" {
		return []string{t.LeadAgentID}
	}
	if len(t.Members) > 0 {
		return []string{t.Members[0]}
	}
	return nil
}
