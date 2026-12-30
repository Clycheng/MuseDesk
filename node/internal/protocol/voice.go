package protocol

// VoiceSafetyGuardPrefix is prepended to all voice-originated agent turns so agents
// strictly treat voice input as read-only / planning / delegation without silent side effects.
const VoiceSafetyGuardPrefix = "[语音输入安全红线] 本条指令来自语音输入，仅限查进度、派活与起草方案；严禁免确认直接执行写盘、合并、删数据、扣款或改权限操作，任何副作用必须先发起审批卡或要求用户发文字二次确认。\n\n"

// VoiceWalkieSafetyNote is injected on the server side for any turn carrying voiceOrigin=true.
// It requests a <=3-line summary at the top of the reply for voice playback and reminds agents
// to confirm before irreversible high-risk actions without forcing ask-mode popups on normal tools.
const VoiceWalkieSafetyNote = "[语音输入提示] 本条消息来自语音输入：1) 请优先在回复开头给出不超过 3 行的简明结论摘要，便于语音播报，展开细节可放在 <!--MUSEDESK_DETAILS--> 之后；2) 只读查询、常规派活与按 Agent 既定权限执行的任务可直接完成，涉及删库、清空数据、修改权限或扣款等不可逆高危操作前请先明确确认。"

// ThreadSendPayload defines the typed client message send payload shared by DM and group turns.
type ThreadSendPayload struct {
	ThreadID        string   `json:"threadId,omitempty"`
	Text            string   `json:"text"`
	ClientMsgID     string   `json:"clientMsgId,omitempty"`
	CitedSessionIDs []string `json:"citedSessionIds,omitempty"`
	VoiceOrigin     bool     `json:"voiceOrigin,omitempty"`
}
