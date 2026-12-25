package orchestrator

import "testing"

func TestNeedsWorkspaceWriteLease(t *testing.T) {
	cases := []struct {
		name      string
		wsPath    string
		agentName string
		agentRole string
		want      bool
	}{
		{
			name:      "empty workspace skips lease",
			wsPath:    "",
			agentName: "MuseDesk 负责人",
			agentRole: "全栈开发",
			want:      false,
		},
		{
			name:      "general pseudo workspace allows parallel agents",
			wsPath:    "/Users/lucno/.musedesk/general",
			agentName: "MuseDesk 负责人",
			agentRole: "全栈开发",
			want:      false,
		},
		{
			name:      "codex scratch workspace allows parallel agents",
			wsPath:    "/Users/lucno/Documents/Codex",
			agentName: "增长项目负责人",
			agentRole: "全栈开发",
			want:      false,
		},
		{
			name:      "real git repo serializes coding agents",
			wsPath:    "/Users/lucno/.gemini/antigravity/scratch/musedesk",
			agentName: "MuseDesk 前端工程师",
			agentRole: "前端工程师",
			want:      true,
		},
		{
			name:      "read-only code reviewer runs concurrently on real repo",
			wsPath:    "/Users/lucno/.gemini/antigravity/scratch/musedesk",
			agentName: "审查助手",
			agentRole: "代码审查",
			want:      false,
		},
		{
			name:      "researcher runs concurrently on real repo",
			wsPath:    "/Users/lucno/.gemini/antigravity/scratch/musedesk",
			agentName: "调研助手",
			agentRole: "调研",
			want:      false,
		},
		{
			name:      "product manager runs concurrently on real repo",
			wsPath:    "/Users/lucno/.gemini/antigravity/scratch/musedesk",
			agentName: "MuseDesk产品经理",
			agentRole: "前端工程师",
			want:      false,
		},
		{
			name:      "ui ux designer runs concurrently on real repo",
			wsPath:    "/Users/lucno/.gemini/antigravity/scratch/musedesk",
			agentName: "MuseDesk UI UX",
			agentRole: "自定义",
			want:      false,
		},
		{
			name:      "qa verifier runs concurrently on real repo",
			wsPath:    "/Users/lucno/.gemini/antigravity/scratch/musedesk",
			agentName: "测试",
			agentRole: "测试验收",
			want:      false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := needsWorkspaceWriteLease(tc.wsPath, tc.agentName, tc.agentRole); got != tc.want {
				t.Fatalf("needsWorkspaceWriteLease(%q, %q, %q) = %v, want %v",
					tc.wsPath, tc.agentName, tc.agentRole, got, tc.want)
			}
		})
	}
}
