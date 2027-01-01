package orchestrator

import (
	"context"
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) resolveGenesisEngine(preferred protocol.EngineID, allowUnprobed bool) protocol.EngineID {
	o.mu.Lock()
	defer o.mu.Unlock()

	if preferred != "" {
		if _, ok := o.drivers[preferred]; ok && (allowUnprobed || o.isEngineReadyLocked(preferred)) {
			return preferred
		}
	}
	if best := o.pickBestReadyEngineLocked(); best != "" {
		return best
	}
	if allowUnprobed {
		if preferred != "" {
			return preferred
		}
		return protocol.EngineClaude
	}
	return ""
}

func (o *Orchestrator) isEngineReadyLocked(id protocol.EngineID) bool {
	for _, st := range o.lastEngines {
		if st.Engine == id && st.LoggedIn {
			return true
		}
	}
	return false
}

func (o *Orchestrator) pickBestReadyEngineLocked() protocol.EngineID {
	for _, id := range []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity} {
		if _, ok := o.drivers[id]; ok && o.isEngineReadyLocked(id) {
			return id
		}
	}
	for _, id := range o.customOrder {
		if _, ok := o.drivers[id]; ok && o.isEngineReadyLocked(id) {
			return id
		}
	}
	// Also scan lastEngines in case a driver was registered without customOrder.
	for _, st := range o.lastEngines {
		if st.LoggedIn {
			if _, ok := o.drivers[st.Engine]; ok {
				return st.Engine
			}
		}
	}
	return ""
}

func consumeIsolatedEngineEvent(
	ctx context.Context,
	engineID protocol.EngineID,
	sess driver.EngineSession,
	ev protocol.AgentEvent,
	sb *strings.Builder,
	lastErrMsg *string,
) (done bool, reply string, err error) {
	switch ev.Kind {
	case "permission.requested":
		if ev.RequestID != "" {
			_ = sess.AnswerPermission(ctx, ev.RequestID, false)
		}
	case "message.delta", "text.delta":
		if ev.Delta != "" {
			sb.WriteString(ev.Delta)
		}
	case "turn.completed":
		if ev.Status == "failed" || ev.Status == "interrupted" {
			if sb.Len() > 0 {
				return true, sb.String(), nil
			}
			msg := strings.TrimSpace(ev.Message)
			if msg == "" {
				msg = *lastErrMsg
			}
			if msg != "" {
				return true, "", fmt.Errorf("%s turn %s: %s", engineID, ev.Status, msg)
			}
			return true, "", fmt.Errorf("%s turn %s", engineID, ev.Status)
		}
		if sb.Len() == 0 {
			return true, "", fmt.Errorf("%s returned empty response", engineID)
		}
		return true, sb.String(), nil
	case "turn.failed", "error":
		if msg := strings.TrimSpace(ev.Message); msg != "" {
			*lastErrMsg = msg
		}
		if sb.Len() > 0 {
			return true, sb.String(), nil
		}
		return true, "", fmt.Errorf("%s error: %s", engineID, *lastErrMsg)
	}
	return false, "", nil
}

// invokeEngineIsolated opens a single-use read-only, zero-tool isolated session on the local AI engine.
func (o *Orchestrator) invokeEngineIsolated(ctx context.Context, engineID protocol.EngineID, systemPrompt, userPrompt string) (string, error) {
	o.mu.Lock()
	drv := o.drivers[engineID]
	ws := o.defaultWorkspace
	o.mu.Unlock()
	if drv == nil {
		return "", fmt.Errorf("engine driver %q not available", engineID)
	}
	sess, err := drv.OpenSession(ctx, driver.SessionOptions{
		WorkspacePath:  ws,
		Permission:     protocol.PermissionReadOnly,
		SystemAppend:   systemPrompt,
		IsolatedServer: true,
	})
	if err != nil {
		return "", err
	}
	defer func() { _ = sess.Close() }()

	if err := sess.SendPrompt(ctx, userPrompt); err != nil {
		return "", err
	}

	var sb strings.Builder
	var lastErrMsg string
	events := sess.Events()
	for {
		select {
		case <-ctx.Done():
			_ = sess.Interrupt(context.Background())
			return sb.String(), ctx.Err()
		case ev, ok := <-events:
			if !ok {
				if sb.Len() > 0 {
					return sb.String(), nil
				}
				if lastErrMsg != "" {
					return "", fmt.Errorf("%s error: %s", engineID, lastErrMsg)
				}
				return "", fmt.Errorf("%s closed with empty response", engineID)
			}
			if done, reply, cerr := consumeIsolatedEngineEvent(ctx, engineID, sess, ev, &sb, &lastErrMsg); done {
				return reply, cerr
			}
		}
	}
}
