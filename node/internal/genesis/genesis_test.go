package genesis

import (
	"archive/zip"
	"bytes"
	"compress/zlib"
	"context"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
)

func TestUploadManagerSecurityQuotasAndCleanup(t *testing.T) {
	base := t.TempDir()
	mgr := NewUploadManager(base)

	// Reject traversal / invalid IDs / unsupported extensions / Windows reserved names.
	badCases := []UploadChunkInput{
		{GenesisID: "../escape", FileID: "f1", FileName: "a.md", TotalSize: 5, ChunkIndex: 0, TotalChunks: 1, DataBase64: base64.StdEncoding.EncodeToString([]byte("hello"))},
		{GenesisID: "gen_ok_1", FileID: "CON", FileName: "a.md", TotalSize: 5, ChunkIndex: 0, TotalChunks: 1, DataBase64: base64.StdEncoding.EncodeToString([]byte("hello"))},
		{GenesisID: "gen_ok_1", FileID: "f1", FileName: "evil.sh", TotalSize: 5, ChunkIndex: 0, TotalChunks: 1, DataBase64: base64.StdEncoding.EncodeToString([]byte("hello"))},
		{GenesisID: "gen_ok_1", FileID: "f1", FileName: "NUL.txt", TotalSize: 5, ChunkIndex: 0, TotalChunks: 1, DataBase64: base64.StdEncoding.EncodeToString([]byte("hello"))},
		{GenesisID: "gen_ok_1", FileID: "f1", FileName: "big.txt", TotalSize: MaxSingleFileBytes + 1, ChunkIndex: 0, TotalChunks: 1, DataBase64: base64.StdEncoding.EncodeToString([]byte("hello"))},
	}
	for i, tc := range badCases {
		ack := mgr.AppendChunk(tc)
		if ack.OK {
			t.Fatalf("case %d expected rejection, got ok", i)
		}
	}

	// Valid multi-chunk upload.
	part1 := []byte("Hello local ")
	part2 := []byte("genesis material!")
	total := int64(len(part1) + len(part2))
	a1 := mgr.AppendChunk(UploadChunkInput{
		GenesisID: "gen_valid_1", FileID: "f1", FileName: "notes.md",
		TotalSize: total, ChunkIndex: 0, TotalChunks: 2,
		DataBase64: base64.StdEncoding.EncodeToString(part1),
	})
	if !a1.OK || a1.Done || a1.ReceivedBytes != int64(len(part1)) {
		t.Fatalf("unexpected chunk 0 ack: %+v", a1)
	}
	a2 := mgr.AppendChunk(UploadChunkInput{
		GenesisID: "gen_valid_1", FileID: "f1", FileName: "notes.md",
		TotalSize: total, ChunkIndex: 1, TotalChunks: 2,
		DataBase64: base64.StdEncoding.EncodeToString(part2),
	})
	if !a2.OK || !a2.Done || a2.ReceivedBytes != total {
		t.Fatalf("unexpected chunk 1 ack: %+v", a2)
	}

	// Upload 4 more files to hit max 5, then 6th must fail.
	for i := 2; i <= 5; i++ {
		ack := mgr.AppendChunk(UploadChunkInput{
			GenesisID: "gen_valid_1", FileID: "f" + string(rune('0'+i)), FileName: "doc.txt",
			TotalSize: 4, ChunkIndex: 0, TotalChunks: 1,
			DataBase64: base64.StdEncoding.EncodeToString([]byte("test")),
		})
		if !ack.OK || !ack.Done {
			t.Fatalf("file %d failed: %+v", i, ack)
		}
	}
	sixth := mgr.AppendChunk(UploadChunkInput{
		GenesisID: "gen_valid_1", FileID: "f6", FileName: "extra.txt",
		TotalSize: 4, ChunkIndex: 0, TotalChunks: 1,
		DataBase64: base64.StdEncoding.EncodeToString([]byte("test")),
	})
	if sixth.OK {
		t.Fatal("expected 6th file to be rejected")
	}

	files := mgr.ResolveFiles("gen_valid_1", []string{"f1"})
	if len(files) != 1 || files[0].FileName != "notes.md" {
		t.Fatalf("unexpected resolved files: %+v", files)
	}
	raw, err := os.ReadFile(files[0].Path)
	if err != nil || string(raw) != "Hello local genesis material!" {
		t.Fatalf("unexpected assembled content: %q (err=%v)", string(raw), err)
	}

	// Cleanup must delete directory completely.
	dir, _ := mgr.SessionDir("gen_valid_1")
	mgr.Cleanup("gen_valid_1")
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("expected temp session dir to be deleted, stat err=%v", err)
	}
}

func makeTestDocx(t *testing.T, xmlBody string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "sample.docx")
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	w, err := zw.Create("word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write([]byte(xmlBody)); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	return p
}

func makeTestPDFWithFlateText(t *testing.T, text string) string {
	t.Helper()
	var zbuf bytes.Buffer
	zw := zlib.NewWriter(&zbuf)
	_, _ = zw.Write([]byte("BT /F1 12 Tf 72 720 Td (" + text + ") Tj ET"))
	_ = zw.Close()

	var pdf bytes.Buffer
	pdf.WriteString("%PDF-1.4\n1 0 obj << /Filter /FlateDecode /Length 100 >>\nstream\n")
	pdf.Write(zbuf.Bytes())
	pdf.WriteString("\nendstream\nendobj\n%%EOF\n")

	p := filepath.Join(t.TempDir(), "contract.pdf")
	if err := os.WriteFile(p, pdf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestExtractFileTextDocxPDFAndSliceMaterials(t *testing.T) {
	ctx := context.Background()

	// 1. DOCX extraction
	docxPath := makeTestDocx(t, `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>付款条款：验收后 15 日内结算。</w:t></w:r></w:p><w:p><w:r><w:t>违约上限：不超过合同总额 20%。</w:t></w:r></w:p></w:body></w:document>`)
	mDocx := ExtractFileText(ctx, UploadedFile{FileID: "f1", FileName: "sample.docx", Path: docxPath})
	if mDocx.Status != "studied" || !strings.Contains(mDocx.Text, "付款条款") || !strings.Contains(mDocx.Text, "违约上限") {
		t.Fatalf("unexpected docx extract: %+v", mDocx)
	}

	// 2. Compressed PDF extraction via pure Go stdlib
	pdfPath := makeTestPDFWithFlateText(t, "MuseDesk B2B SaaS SLA Agreement Payment Terms and Liability Cap 2026")
	mPDF := ExtractFileText(ctx, UploadedFile{FileID: "f2", FileName: "contract.pdf", Path: pdfPath})
	if mPDF.Status != "studied" || !strings.Contains(mPDF.Text, "Liability Cap 2026") {
		t.Fatalf("unexpected pdf extract: %+v", mPDF)
	}

	// 3. Scanned/image-only PDF -> safely marked skipped without error
	scannedPath := filepath.Join(t.TempDir(), "scan.pdf")
	if err := os.WriteFile(scannedPath, []byte("%PDF-1.4\n1 0 obj << /Subtype /Image >> stream\n\x00\x01\x02\x03\nendstream\n%%EOF"), 0o600); err != nil {
		t.Fatal(err)
	}
	mScan := ExtractFileText(ctx, UploadedFile{FileID: "f3", FileName: "scan.pdf", Path: scannedPath})
	if mScan.Status != "skipped" || mScan.Reason != "no_readable_text" {
		t.Fatalf("expected scanned PDF skipped/no_readable_text, got %+v", mScan)
	}

	// 4. SliceMaterials 18,000 rune cap with head 60% + tail 40%
	longText := "HEAD_MARKER_" + strings.Repeat("甲", 25000) + "_TAIL_MARKER"
	_, combined := SliceMaterials([]ExtractedMaterial{
		{FileID: "f1", FileName: "long.md", Status: "studied", Text: longText},
	}, 18000)
	if !strings.Contains(combined, "HEAD_MARKER_") || !strings.Contains(combined, "_TAIL_MARKER") {
		t.Fatalf("expected head and tail preserved in sliced output")
	}
	if utf8.RuneCountInString(combined) > 18100 {
		t.Fatalf("sliced text exceeded budget: %d runes", utf8.RuneCountInString(combined))
	}
}

func sampleOfficialCatalog() []OfficialSkillOption {
	return []OfficialSkillOption{
		{ID: "contract-review", DisplayName: "合同与条款风险清单", Category: "office", Description: "审查合同风险"},
		{ID: "spreadsheet-insights", DisplayName: "表格数据解读与摘要", Category: "efficiency", Description: "分析业务数据表"},
		{ID: "market-research", DisplayName: "竞品与行业结构化调研", Category: "office", Description: "竞品与行业调研"},
	}
}

func TestRunFourActCreateFlow(t *testing.T) {
	calls := 0
	var events []Event
	draft, err := Run(context.Background(), RunRequest{
		GenesisID:      "gen_full_1",
		Mode:           ModeCreate,
		Prompt:         "帮我盯紧跨境投放数据、敢说真话的冷面增长分析师",
		Engine:         protocol.EngineClaude,
		Locale:         "zh-CN",
		OfficialSkills: sampleOfficialCatalog(),
		ExistingNames:  []string{"沈凛"},
		Invoke: func(_ context.Context, _ protocol.EngineID, sys, _ string) (string, error) {
			calls++
			switch calls {
			case 1:
				return "```json\n" + `{
					"name": "沈凛",
					"role": "跨境投放增长分析师",
					"summary": "盯紧 ROI 与退货率，发现异常先给排查顺序。",
					"strengths": ["投放复盘", "ROI 诊断", "渠道归因"],
					"principles": "用真实成交和退货率衡量渠道质量。",
					"redLines": ["只看净 ROI，不拿曝光粉饰报表。", "异常波动先给排查步骤。", "不编造未在表中的归因。"],
					"instructions": "你是沈凛，专注跨境投放增长复盘。",
					"greeting": "你好，我是沈凛，把投放报表发我，我直接看异常。",
					"examplePrompts": ["分析本周广告 ROI", "排查 Meta 转化下跌", "给出下周预算分配"],
					"grad": 1
				}` + "\n```", nil
			case 2:
				return `{
					"matchedOfficialSkillIds": ["spreadsheet-insights", "non-existent-skill", "market-research"],
					"customSkill": {
						"skillId": "Cross Border ROI Audit!!",
						"displayName": "跨境投放 ROI 异常诊断规程",
						"displayNameEn": "Cross-Border ROI Audit",
						"description": "解读 Meta/Google 周报并定位退货与转化异常。",
						"trigger": "分析广告周报或预算重分配时启用",
						"steps": ["核对口径", "计算净 ROI", "定位异常渠道"],
						"antiPatterns": ["只看点击率不看退货率"],
						"checklist": ["是否标注了缺失字段"]
					}
				}`, nil
			default:
				return `{
					"challenge": "某渠道点击率大涨 40% 但净 ROI 跌了 15%，怎么判断？",
					"blindSpot": "未区分新客拉新与老客复购口径。",
					"reinforcedRule": "对比渠道表现前先拆分新客与老客口径，避免混算。"
				}`, nil
			}
		},
		OnEvent: func(ev Event) { events = append(events, ev) },
	})
	if err != nil {
		t.Fatalf("Run failed: %v", err)
	}
	if draft.Name != "沈凛 2" {
		t.Fatalf("expected deduplicated name '沈凛 2', got %q", draft.Name)
	}
	if len(draft.MatchedOfficialSkillIDs) != 2 || draft.MatchedOfficialSkillIDs[0] != "spreadsheet-insights" {
		t.Fatalf("expected invalid official skill filtered out, got %v", draft.MatchedOfficialSkillIDs)
	}
	if draft.CustomSkill == nil || !skillhub.IsSafeSkillSlug(draft.CustomSkill.SkillID) {
		t.Fatalf("expected safe slugified custom skill, got %+v", draft.CustomSkill)
	}
	if !strings.Contains(draft.Instructions, "拆分新客与老客口径") {
		t.Fatalf("expected Act 3 reinforcedRule appended to instructions, got %q", draft.Instructions)
	}
	if draft.Degraded {
		t.Fatalf("expected non-degraded happy path, got reason=%q", draft.DegradedReason)
	}
	if len(events) < 7 {
		t.Fatalf("expected all 4-act events emitted, got %d", len(events))
	}
}

func TestRunSpecializeAndWeakModelDegradation(t *testing.T) {
	// 1. Specialize skips Act 1 & Act 3, runs Act 2 once and names "<base> · 业务特训".
	invocations := 0
	draft, err := Run(context.Background(), RunRequest{
		GenesisID: "gen_spec_1",
		Mode:      ModeSpecialize,
		Prompt:    "我们是 B2B SaaS，合同重点盯数据归属与 SLA 违约金",
		Engine:    protocol.EngineCodex,
		Locale:    "zh-CN",
		BasePreset: &BasePresetInput{
			PresetID:     "preset-chenmo",
			Name:         "陈默",
			Role:         "合同与方案审校",
			Summary:      "排查合同风险",
			Instructions: "基础合同审校规程",
			RedLines:     []string{"只盯风险", "按高中低分级", "非正式律师意见"},
			SkillRefs:    []protocol.SkillRef{{ID: "contract-review", Source: "official", Version: "1.0.0"}},
		},
		OfficialSkills: sampleOfficialCatalog(),
		Invoke: func(_ context.Context, _ protocol.EngineID, _, _ string) (string, error) {
			invocations++
			return `{"matchedOfficialSkillIds":["contract-review"],"enhancedInstructions":"基础合同审校规程\n补充 B2B SaaS 数据归属与 SLA 违约金审查","customSkill":{"skillId":"saas-sla-audit","displayName":"B2B SaaS 合同 SLA 审查","description":"专盯数据归属与 SLA 违约金"}}`, nil
		},
	})
	if err != nil {
		t.Fatalf("specialize failed: %v", err)
	}
	if invocations != 1 {
		t.Fatalf("specialize must invoke engine only once (Act 2), got %d", invocations)
	}
	if draft.Name != "陈默 · 业务特训" || draft.PresetID != "preset-chenmo" {
		t.Fatalf("unexpected specialized draft: name=%q presetId=%q", draft.Name, draft.PresetID)
	}

	// 2. Weak model degradation: Act 1 bad JSON retried once -> succeeds on attempt 2; Act 2 & Act 3 timeout -> still reaches Act 4 degraded!
	var mu sync.Mutex
	actCalls := 0
	var skippedActs []string
	degDraft, err := Run(context.Background(), RunRequest{
		GenesisID:      "gen_deg_1",
		Mode:           ModeCreate,
		Prompt:         "帮我审合同风险",
		Engine:         protocol.EngineClaude,
		Locale:         "zh-CN",
		OfficialSkills: sampleOfficialCatalog(),
		Act1Timeout:    200 * time.Millisecond,
		Act2Timeout:    40 * time.Millisecond,
		Act3Timeout:    40 * time.Millisecond,
		Invoke: func(ctx context.Context, _ protocol.EngineID, _, _ string) (string, error) {
			mu.Lock()
			actCalls++
			n := actCalls
			mu.Unlock()
			switch n {
			case 1:
				return "not valid json at all", nil
			case 2:
				return `{"name":"林审","role":"合同风险顾问","summary":"排查合同风险","redLines":["先标高风险"],"instructions":"逐条审合同","greeting":"你好，我是林审"}`, nil
			default:
				<-ctx.Done()
				return "", ctx.Err()
			}
		},
		OnEvent: func(ev Event) {
			if ev.Status == StatusSkipped {
				skippedActs = append(skippedActs, ev.Act)
			}
		},
	})
	if err != nil {
		t.Fatalf("expected degraded genesis to still finish Act 4, got err=%v", err)
	}
	if !degDraft.Degraded || degDraft.Name != "林审" {
		t.Fatalf("expected degraded draft with Act 1 name '林审', got %+v", degDraft)
	}
	if len(skippedActs) != 2 || skippedActs[0] != ActSkills || skippedActs[1] != ActRehearsal {
		t.Fatalf("expected act2 & act3 skipped, got %v", skippedActs)
	}
	if len(degDraft.MatchedOfficialSkillIDs) == 0 || degDraft.MatchedOfficialSkillIDs[0] != "contract-review" {
		t.Fatalf("expected keyword fallback official skill contract-review, got %v", degDraft.MatchedOfficialSkillIDs)
	}
}

func TestRunCancellationStopsImmediately(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	var gotCancelled bool
	_, err := Run(ctx, RunRequest{
		GenesisID:      "gen_cancel_1",
		Mode:           ModeCreate,
		Prompt:         "测试取消",
		Engine:         protocol.EngineClaude,
		OfficialSkills: sampleOfficialCatalog(),
		Invoke: func(ictx context.Context, _ protocol.EngineID, _, _ string) (string, error) {
			cancel()
			<-ictx.Done()
			return "", ictx.Err()
		},
		OnEvent: func(ev Event) {
			if ev.Status == StatusCancelled {
				gotCancelled = true
			}
		},
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
	if !gotCancelled {
		t.Fatal("expected cancelled event emitted")
	}
}

func TestRunUnifiedSingleShotCreateFlow(t *testing.T) {
	calls := 0
	var actsCompleted []string
	draft, err := Run(context.Background(), RunRequest{
		GenesisID:      "gen_unified_1",
		Mode:           ModeCreate,
		Prompt:         "帮我盯紧跨境投放数据、敢说真话的冷面增长分析师",
		Engine:         protocol.EngineClaude,
		Locale:         "zh-CN",
		OfficialSkills: sampleOfficialCatalog(),
		Invoke: func(_ context.Context, _ protocol.EngineID, _, _ string) (string, error) {
			calls++
			return `{
				"identity": {
					"name": "陆策",
					"role": "跨境投放增长分析师",
					"summary": "盯紧净 ROI 与退货率，发现异常先给排查顺序。",
					"strengths": ["投放复盘", "ROI 诊断", "渠道归因"],
					"principles": "用真实成交和退货率衡量渠道质量。",
					"redLines": ["只看净 ROI，不拿曝光粉饰报表。", "异常波动先给排查步骤。", "不编造未在表中的归因。"],
					"instructions": "你是陆策，专注跨境投放增长复盘。",
					"greeting": "你好，我是陆策，把投放报表发我，我直接看异常。",
					"examplePrompts": ["分析本周广告 ROI", "排查 Meta 转化下跌", "给出下周预算分配"],
					"grad": 2
				},
				"matchedOfficialSkillIds": ["spreadsheet-insights", "market-research", "fake-id"],
				"customSkill": {
					"skillId": "roi-fast-audit",
					"displayName": "投放 ROI 极速诊断",
					"displayNameEn": "Fast ROI Audit",
					"description": "定位异常投放渠道与退货波动。",
					"trigger": "分析广告周报时",
					"steps": ["核对净成交口径", "对比渠道净 ROI", "列出止损动作"],
					"antiPatterns": ["只看点击率不看退货率"],
					"checklist": ["是否拆分了新老客口径"]
				},
				"rehearsal": {
					"challenge": "曝光暴涨 50% 但净 ROI 跌 20%，怎么排查？",
					"blindSpot": "未区分新客拉新与老客复购口径。",
					"reinforcedRule": "对比渠道表现前先拆分新客与老客口径。"
				}
			}`, nil
		},
		OnEvent: func(ev Event) {
			if ev.Status == StatusCompleted {
				actsCompleted = append(actsCompleted, ev.Act)
			}
		},
	})
	if err != nil {
		t.Fatalf("unified Run failed: %v", err)
	}
	if calls != 1 {
		t.Fatalf("expected exactly 1 engine invocation for unified synthesis, got %d", calls)
	}
	if draft.Name != "陆策" || draft.Degraded {
		t.Fatalf("unexpected unified draft: %+v", draft)
	}
	if len(draft.MatchedOfficialSkillIDs) != 2 || draft.MatchedOfficialSkillIDs[0] != "spreadsheet-insights" {
		t.Fatalf("unexpected matched official skills: %v", draft.MatchedOfficialSkillIDs)
	}
	if draft.CustomSkill == nil || draft.CustomSkill.SkillID != "roi-fast-audit" || !strings.Contains(draft.CustomSkill.Markdown, "投放 ROI 极速诊断") {
		t.Fatalf("unexpected unified custom skill: %+v", draft.CustomSkill)
	}
	if draft.Rehearsal == nil || !strings.Contains(draft.Instructions, "对比渠道表现前先拆分新客与老客口径") {
		t.Fatalf("expected unified rehearsal reinforced rule appended, got rehearsal=%+v instructions=%q", draft.Rehearsal, draft.Instructions)
	}
	if strings.Join(actsCompleted, ",") != "act1_identity,act2_skills,act3_rehearsal,act4_ready" {
		t.Fatalf("expected all 4 acts completed in order, got %v", actsCompleted)
	}
}

func TestRunAct1FailureEmitsErrorAndNeverFabricatesFallback(t *testing.T) {
	t.Run("timeout returns act1_timeout error without fake fallback draft", func(t *testing.T) {
		var errEv *Event
		draft, err := Run(context.Background(), RunRequest{
			GenesisID:      "gen_timeout_1",
			Mode:           ModeCreate,
			Prompt:         "帮我造一个极其严格的 Code Review 专家",
			Engine:         protocol.EngineAntigravity,
			Locale:         "zh-CN",
			OfficialSkills: sampleOfficialCatalog(),
			Act1Timeout:    30 * time.Millisecond,
			Invoke: func(ctx context.Context, _ protocol.EngineID, _, _ string) (string, error) {
				<-ctx.Done()
				return "", ctx.Err()
			},
			OnEvent: func(ev Event) {
				if ev.Status == StatusError {
					cp := ev
					errEv = &cp
				}
			},
		})
		if draft != nil {
			t.Fatalf("expected nil draft on Act 1 timeout, got %+v", draft)
		}
		var failErr *FailureError
		if !errors.As(err, &failErr) || failErr.Code != ErrCodeAct1Timeout {
			t.Fatalf("expected FailureError(%s), got %v", ErrCodeAct1Timeout, err)
		}
		if errEv == nil || errEv.ErrorCode != ErrCodeAct1Timeout || !strings.Contains(errEv.Message, "antigravity") {
			t.Fatalf("expected StatusError event with engine name, got %+v", errEv)
		}
	})

	t.Run("engine error returns act1_engine_error immediately without fake fallback", func(t *testing.T) {
		calls := 0
		var errEv *Event
		draft, err := Run(context.Background(), RunRequest{
			GenesisID:      "gen_eng_err_1",
			Mode:           ModeCreate,
			Prompt:         "严格代码审查专家",
			Engine:         protocol.EngineCodex,
			Locale:         "zh-CN",
			OfficialSkills: sampleOfficialCatalog(),
			Invoke: func(_ context.Context, _ protocol.EngineID, _, _ string) (string, error) {
				calls++
				return "", errors.New("codex auth expired")
			},
			OnEvent: func(ev Event) {
				if ev.Status == StatusError {
					cp := ev
					errEv = &cp
				}
			},
		})
		if draft != nil || calls != 1 {
			t.Fatalf("expected nil draft and 1 attempt on engine error, got draft=%+v calls=%d", draft, calls)
		}
		var failErr *FailureError
		if !errors.As(err, &failErr) || failErr.Code != ErrCodeAct1EngineError {
			t.Fatalf("expected FailureError(%s), got %v", ErrCodeAct1EngineError, err)
		}
		if errEv == nil || !strings.Contains(errEv.Message, "codex") || !strings.Contains(errEv.Message, "auth expired") {
			t.Fatalf("expected actionable error message, got %+v", errEv)
		}
	})

	t.Run("invalid or incomplete JSON retries with original user prompt then fails cleanly", func(t *testing.T) {
		var prompts []string
		draft, err := Run(context.Background(), RunRequest{
			GenesisID:      "gen_bad_json_1",
			Mode:           ModeCreate,
			Prompt:         "严厉的代码审查架构师，拒绝垃圾代码",
			Engine:         protocol.EngineClaude,
			Locale:         "zh-CN",
			OfficialSkills: sampleOfficialCatalog(),
			Invoke: func(_ context.Context, _ protocol.EngineID, _, userPrompt string) (string, error) {
				prompts = append(prompts, userPrompt)
				if len(prompts) == 1 {
					return "好的，我来帮你设计一个员工", nil
				}
				// Missing summary & instructions must still be rejected, never filled with raw prompt.
				return `{"name":"甲","role":"审查"}`, nil
			},
		})
		if draft != nil {
			t.Fatalf("expected nil draft on persistent invalid/incomplete JSON, got %+v", draft)
		}
		if len(prompts) != 2 {
			t.Fatalf("expected 2 attempts (initial + repair), got %d", len(prompts))
		}
		if !strings.Contains(prompts[1], "严厉的代码审查架构师，拒绝垃圾代码") {
			t.Fatalf("expected retry repair prompt to preserve original user prompt, got %q", prompts[1])
		}
		var failErr *FailureError
		if !errors.As(err, &failErr) || failErr.Code != ErrCodeAct1ParseFailed {
			t.Fatalf("expected FailureError(%s), got %v", ErrCodeAct1ParseFailed, err)
		}
	})
}

func TestResolveUniqueNameNoSuffixStacking(t *testing.T) {
	cases := []struct {
		name     string
		desired  string
		existing []string
		want     string
	}{
		{
			name:     "exact unused name preserved verbatim",
			desired:  "周衡",
			existing: []string{"陈默", "林澄"},
			want:     "周衡",
		},
		{
			name:     "exact unused name with numeric suffix preserved verbatim",
			desired:  "周衡 4",
			existing: []string{"周衡", "周衡 2"},
			want:     "周衡 4",
		},
		{
			name:     "first collision assigns suffix 2",
			desired:  "周衡",
			existing: []string{"周衡"},
			want:     "周衡 2",
		},
		{
			name:     "sequential assignment skips taken numbers",
			desired:  "周衡",
			existing: []string{"周衡", "周衡 2", "周衡 3"},
			want:     "周衡 4",
		},
		{
			name:     "never stacks suffix on existing numbered name",
			desired:  "周衡 4",
			existing: []string{"周衡", "周衡 2", "周衡 3", "周衡 4"},
			want:     "周衡 5",
		},
		{
			name:     "strips already stacked numeric suffixes before incrementing",
			desired:  "周衡 4 2",
			existing: []string{"周衡", "周衡 2", "周衡 3", "周衡 4", "周衡 4 2"},
			want:     "周衡 5",
		},
		{
			name:     "fills gap when middle number is free",
			desired:  "周衡 4",
			existing: []string{"周衡", "周衡 2", "周衡 4"},
			want:     "周衡 3",
		},
		{
			name:     "case-insensitive collision on English name without stacking",
			desired:  "alex 2",
			existing: []string{"Alex", "Alex 2"},
			want:     "alex 3",
		},
		{
			name:     "empty desired falls back to default",
			desired:  "   ",
			existing: []string{"林澄"},
			want:     "林澄 2",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := ResolveUniqueName(tc.desired, tc.existing)
			if got != tc.want {
				t.Fatalf("ResolveUniqueName(%q, %v) = %q, want %q", tc.desired, tc.existing, got, tc.want)
			}
		})
	}
}
