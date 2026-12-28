package channel

import "context"

type ChannelKind string

const (
	KindWeixin ChannelKind = "weixin"
	KindFeishu ChannelKind = "feishu"
)

type ChannelState string

const (
	StateDisabled     ChannelState = "disabled"
	StateDisconnected ChannelState = "disconnected"
	StateConnecting   ChannelState = "connecting"
	StateConnected    ChannelState = "connected"
	StateError        ChannelState = "error"
)

type InboundAttachment struct {
	Name       string `json:"name"`
	MimeType   string `json:"mimeType"`
	DataBase64 string `json:"dataBase64"`
}

type InboundMessage struct {
	Channel      ChannelKind
	ChatID       string // WeChat from_user_id or Feishu chat_id
	SenderID     string
	Text         string
	Notice       string // Immediate channel-level notice (e.g., untranscribed voice) without invoking an agent
	Attachments  []InboundAttachment
	ContextToken string // WeChat iLink context_token (must be echoed on reply)
	MessageID    string
	IsGroup      bool
	IsVoice      bool
}

type OutboundTarget struct {
	Channel      ChannelKind
	ChatID       string
	ContextToken string
	ReplyToID    string
}

type ChannelStatus struct {
	Kind           ChannelKind  `json:"kind"`
	Enabled        bool         `json:"enabled"`
	Configured     bool         `json:"configured"`
	State          ChannelState `json:"state"`
	AccountLabel   string       `json:"accountLabel,omitempty"`
	Detail         string       `json:"detail,omitempty"`
	LastError      string       `json:"lastError,omitempty"`
	LastMessageAt  int64        `json:"lastMessageAt,omitempty"`
	BoundThreadID  string       `json:"boundThreadId,omitempty"`
}

type Adapter interface {
	Kind() ChannelKind
	Status() ChannelStatus
	Start(ctx context.Context, onInbound func(InboundMessage)) error
	SendText(ctx context.Context, target OutboundTarget, title, text string) error
	SendMedia(ctx context.Context, target OutboundTarget, filePath, name, mimeType string) error
	Stop()
}
