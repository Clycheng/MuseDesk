package protocol

// VoiceSafetyGuardPrefix is prepended to all voice-originated agent turns so agents
// strictly treat voice input as read-only / planning / delegation without silent side effects.
const VoiceSafetyGuardPrefix = "[语音输入安全红线] 本条指令来自语音输入，仅限查进度、派活与起草方案；严禁免确认直接执行写盘、合并、删数据、扣款或改权限操作，任何副作用必须先发起审批卡或要求用户发文字二次确认。\n\n"

// VoiceWalkieSafetyNote is injected on the server side for any turn carrying voiceOrigin=true.
// It reinforces explicit click confirmation before side effects and requests a <=3-line summary
// at the top of the reply for short-summary TTS playback.
const VoiceWalkieSafetyNote = "[语音对讲安全红线] 本条消息来自语音输入：1) 本轮已强制降级为审批模式（ask），任何写盘、执行命令、删除数据、修改权限或平台管理操作必须等待用户显式点击确认，严禁绕过确认；2) 请优先在回复开头给出不超过 3 行的简明结论摘要，便于语音播报，展开细节可放在 <!--MUSEDESK_DETAILS--> 之后。"

// ThreadSendPayload defines the typed client message send payload shared by DM and group turns.
type ThreadSendPayload struct {
	ThreadID        string   `json:"threadId,omitempty"`
	Text            string   `json:"text"`
	ClientMsgID     string   `json:"clientMsgId,omitempty"`
	CitedSessionIDs []string `json:"citedSessionIds,omitempty"`
	VoiceOrigin     bool     `json:"voiceOrigin,omitempty"`
}
