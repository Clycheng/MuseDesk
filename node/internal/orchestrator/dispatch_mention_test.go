package orchestrator

import (
	"reflect"
	"testing"
)

func newMentionTestOrchestrator() (*Orchestrator, string) {
	o := &Orchestrator{
		agents: map[string]*AgentRecord{
			"a_lead":  {ID: "a_lead", Name: "负责人"},
			"a_short": {ID: "a_short", Name: "测试"},
			"a_long":  {ID: "a_long", Name: "测试工程师"},
			"a_dev":   {ID: "a_dev", Name: "Dev"},
		},
		threads: map[string]*ThreadRecord{
			"g_team": {
				ID:          "g_team",
				Type:        "group",
				LeadAgentID: "a_lead",
				// Include a duplicate member ID and a dangling/missing member ID to verify
				// order preservation, deduplication, and invalid-agent skipping.
				Members: []string{"a_lead", "a_short", "a_missing", "a_long", "a_short", "a_dev"},
			},
			"dm_1": {
				ID:      "dm_1",
				Type:    "dm",
				AgentID: "a_dev",
			},
		},
	}
	return o, "g_team"
}

func TestResolveRecipientsBroadcastAllVariants(t *testing.T) {
	o, gid := newMentionTestOrchestrator()
	wantAll := []string{"a_lead", "a_short", "a_long", "a_dev"}

	cases := []struct {
		name string
		text string
	}{
		{name: "cjk_quanti", text: "@全体成员 大家同步一下当前进度"},
		{name: "cjk_suoyouren", text: "请 @所有人 评审这个方案"},
		{name: "cjk_parenthesized", text: "（@全体成员）今天下午三点对齐"},
		{name: "en_titlecase", text: "@All please review the release checklist"},
		{name: "en_lowercase_cjk_ctx", text: "请 @all 看下最新文档"},
		{name: "en_uppercase_bang", text: "@ALL! Ready to ship?"},
		{name: "en_end_of_string", text: "Status update for @all"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := o.ResolveRecipients(gid, tc.text)
			if !reflect.DeepEqual(got, wantAll) {
				t.Fatalf("ResolveRecipients(%q) = %v, want %v", tc.text, got, wantAll)
			}
		})
	}
}

func TestResolveRecipientsBroadcastAllFalsePositives(t *testing.T) {
	o, gid := newMentionTestOrchestrator()
	// When no valid broadcast or member mention matches, fallback goes to LeadAgentID.
	wantFallback := []string{"a_lead"}

	cases := []struct {
		name string
		text string
	}{
		{name: "email_domain", text: "Please email foo@all.com for access"},
		{name: "word_prefix", text: "Check @alley for the map"},
		{name: "email_local_user", text: "Contact user@all or admin@all-team.io"},
		{name: "cjk_email_local", text: "invalid a@全体成员 should not trigger"},
		{name: "inline_code_all", text: "Use `@all` in the prompt template"},
		{name: "inline_double_tick", text: "Example ``@全体成员`` inside code"},
		{name: "fenced_backtick_block", text: "示例：\n```\n@全体成员\n@All\n```\n以上不要群发"},
		{name: "fenced_tilde_block", text: "示例：\n~~~text\n@所有人\n~~~\n不要触发"},
		{name: "hyphenated_handle", text: "Ping @all-hands later"},
		{name: "underscored_handle", text: "Check @all_members variable"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if hasBroadcastAllMention(tc.text) {
				t.Fatalf("hasBroadcastAllMention(%q) = true, want false", tc.text)
			}
			got := o.ResolveRecipients(gid, tc.text)
			if !reflect.DeepEqual(got, wantFallback) {
				t.Fatalf("ResolveRecipients(%q) = %v, want fallback %v", tc.text, got, wantFallback)
			}
		})
	}
}

func TestResolveRecipientsPrefixDisambiguationAndOrder(t *testing.T) {
	o, gid := newMentionTestOrchestrator()

	// Longer name @测试工程师 must NOT falsely trigger shorter prefix member @测试.
	got := o.ResolveRecipients(gid, "请 @测试工程师 跑一遍回归测试")
	want := []string{"a_long"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("expected ONLY [a_long] for @测试工程师, got %v", got)
	}

	// Mentioning both returns members in thread t.Members order, deduplicated.
	gotBoth := o.ResolveRecipients(gid, "请 @Dev 和 @测试工程师 还有 @测试 和 @Dev 一起看")
	wantBoth := []string{"a_short", "a_long", "a_dev"}
	if !reflect.DeepEqual(gotBoth, wantBoth) {
		t.Fatalf("expected members order %v, got %v", wantBoth, gotBoth)
	}

	// Code spans and ASCII word extensions must not misfire on individual member names.
	gotIgnored := o.ResolveRecipients(gid, "不要触发 `@Dev` 或 `@测试` 或 @Developer 或 dev@Dev.com")
	if !reflect.DeepEqual(gotIgnored, []string{"a_lead"}) {
		t.Fatalf("expected lead fallback when mentions are in code/email/prefix, got %v", gotIgnored)
	}

	// DM thread always returns its single agent even if text contains @全体成员.
	gotDM := o.ResolveRecipients("dm_1", "@全体成员 hello")
	if !reflect.DeepEqual(gotDM, []string{"a_dev"}) {
		t.Fatalf("expected DM recipient [a_dev], got %v", gotDM)
	}
}

func TestExtractMentionedGroupMembersAntiRelayStormNoBroadcastAll(t *testing.T) {
	agents := map[string]*AgentRecord{
		"a_sender": {ID: "a_sender", Name: "负责人"},
		"a_short":  {ID: "a_short", Name: "测试"},
		"a_long":   {ID: "a_long", Name: "测试工程师"},
		"a_dev":    {ID: "a_dev", Name: "Dev"},
	}
	members := []string{"a_sender", "a_short", "a_long", "a_dev"}

	// Iron rule: agent-to-agent relay extraction MUST NEVER expand @全体成员 / @所有人 / @All.
	got := extractMentionedGroupMembers("@全体成员 @所有人 @All 大家看看这个结论", "a_sender", members, agents)
	if len(got) != 0 {
		t.Fatalf("anti-relay-storm violation: expected 0 recipients for broadcast tokens in agent reply, got %v", got)
	}
}
