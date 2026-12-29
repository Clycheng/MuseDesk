package genesis

import (
	"encoding/json"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestExtractJSONObject(t *testing.T) {
	t.Run("bare JSON fast path", func(t *testing.T) {
		raw := `  {"name":"沈凛","role":"增长分析师","grad":2}  `
		got, err := extractJSONObject(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		var obj map[string]any
		if err := json.Unmarshal(got, &obj); err != nil {
			t.Fatalf("invalid extracted JSON: %v", err)
		}
		if obj["name"] != "沈凛" {
			t.Fatalf("expected name 沈凛, got %v", obj["name"])
		}
	})

	t.Run("fenced json block", func(t *testing.T) {
		raw := "```json\n{\"name\":\"陆策\",\"role\":\"架构师\"}\n```"
		got, err := extractJSONObject(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		var obj map[string]string
		if err := json.Unmarshal(got, &obj); err != nil || obj["name"] != "陆策" {
			t.Fatalf("unexpected extracted payload: %q (err=%v)", string(got), err)
		}
	})

	t.Run("JSON with embedded triple-backtick bash block and braces inside string fields", func(t *testing.T) {
		inner := `{
  "identity": {
    "name": "陈锋",
    "role": "全栈代码审查专家",
    "instructions": "执行检查时运行:\n` + "```" + `bash\ngo test ./... && echo \"{ok}\"\n` + "```" + `\n注意不要遗漏 {edge} 与 \\\"quoted\\\" 边界。"
  },
  "customSkill": {
    "skillId": "code-audit",
    "body": "示例:\n` + "```" + `go\nfunc f() { return }\n` + "```" + `"
  }
}`
		cases := []struct {
			name string
			raw  string
		}{
			{name: "bare", raw: inner},
			{name: "fenced", raw: "```json\n" + inner + "\n```"},
			{name: "prose plus fenced", raw: "下面是生成的完整配置：\n```json\n" + inner + "\n```\n请查收。"},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				got, err := extractJSONObject(tc.raw)
				if err != nil {
					t.Fatalf("extractJSONObject failed: %v", err)
				}
				var parsed struct {
					Identity struct {
						Name         string `json:"name"`
						Instructions string `json:"instructions"`
					} `json:"identity"`
					CustomSkill struct {
						Body string `json:"body"`
					} `json:"customSkill"`
				}
				if err := json.Unmarshal(got, &parsed); err != nil {
					t.Fatalf("unmarshal failed: %v (raw=%s)", err, string(got))
				}
				if parsed.Identity.Name != "陈锋" {
					t.Fatalf("expected name 陈锋, got %q", parsed.Identity.Name)
				}
				if !strings.Contains(parsed.Identity.Instructions, "```bash") || !strings.Contains(parsed.CustomSkill.Body, "func f() { return }") {
					t.Fatalf("embedded code blocks or braces corrupted: instructions=%q body=%q", parsed.Identity.Instructions, parsed.CustomSkill.Body)
				}
			})
		}
	})

	t.Run("prose with earlier code block and Chinese/English commentary", func(t *testing.T) {
		raw := "好的，先给一段参考命令：\n```bash\necho \"hello {not-json}\"\n```\nHere is the final employee JSON:\n```json\n{\"name\":\"林禾\",\"role\":\"法务审校\",\"summary\":\"专盯违约与赔付上限\"}\n```\n希望符合你的要求！"
		got, err := extractJSONObject(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		var obj map[string]string
		if err := json.Unmarshal(got, &obj); err != nil || obj["name"] != "林禾" {
			t.Fatalf("unexpected payload: %q (err=%v)", string(got), err)
		}
	})

	t.Run("prose with unmatched brace and quotes before real JSON", func(t *testing.T) {
		raw := "说明：不要输出 {placeholder 这样的 \"未闭合引号 占位符。\n正式结果如下：\n{\"name\":\"周衡\",\"role\":\"产品策划\",\"summary\":\"聚焦用户留存\"}\n结束。"
		got, err := extractJSONObject(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		var obj map[string]string
		if err := json.Unmarshal(got, &obj); err != nil || obj["name"] != "周衡" {
			t.Fatalf("unexpected payload: %q (err=%v)", string(got), err)
		}
	})

	t.Run("multiple JSON objects prefers largest valid payload", func(t *testing.T) {
		raw := "Example schema hint: {\"ok\": true}.\n\nFull payload:\n```json\n{\"identity\":{\"name\":\"顾青\",\"role\":\"财务分析顾问\",\"summary\":\"按净现金流审视经营报表\",\"instructions\":\"先核对口径再出结论\"},\"matchedOfficialSkillIds\":[\"spreadsheet-insights\"]}\n```\nTrailing note: {\"done\":1}."
		got, err := extractJSONObject(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		var parsed struct {
			Identity struct {
				Name string `json:"name"`
			} `json:"identity"`
		}
		if err := json.Unmarshal(got, &parsed); err != nil || parsed.Identity.Name != "顾青" {
			t.Fatalf("expected largest payload with name 顾青, got %q (err=%v)", string(got), err)
		}
	})

	t.Run("error cases preserve clear diagnostics", func(t *testing.T) {
		errCases := []struct {
			name    string
			raw     string
			wantSub string
		}{
			{name: "empty", raw: "   \n\t ", wantSub: "empty model response"},
			{name: "no object", raw: "好的，我来帮你设计一个员工", wantSub: "no JSON object found"},
			{name: "malformed object", raw: "```json\n{name: invalid,}\n```", wantSub: "not valid JSON"},
			{name: "unterminated object", raw: "```json\n{\"name\":\"Alice\",\"role\":\"Eng\"", wantSub: "unterminated JSON object"},
		}
		for _, tc := range errCases {
			t.Run(tc.name, func(t *testing.T) {
				got, err := extractJSONObject(tc.raw)
				if err == nil {
					t.Fatalf("expected error containing %q, got payload %q", tc.wantSub, string(got))
				}
				if !strings.Contains(err.Error(), tc.wantSub) {
					t.Fatalf("expected error containing %q, got %q", tc.wantSub, err.Error())
				}
			})
		}
	})
}

func TestSanitizeLogPreview(t *testing.T) {
	raw := "  line1\r\n\tline2   \n\nline3\x00\x07  "
	got := sanitizeLogPreview(raw, 400)
	if got != "line1 line2 line3" {
		t.Fatalf("unexpected sanitized preview: %q", got)
	}

	long := strings.Repeat("中", 500)
	trunc := sanitizeLogPreview(long, 400)
	if utf8.RuneCountInString(trunc) != 400 {
		t.Fatalf("expected 400 runes, got %d", utf8.RuneCountInString(trunc))
	}
}
