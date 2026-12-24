package driver

import (
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestSessionEmitAfterCloseNeverPanics(t *testing.T) {
	agy := &agySession{events: make(chan protocol.AgentEvent, 4)}
	if !agy.Alive() {
		t.Fatal("expected agySession Alive()=true before close")
	}
	agy.closeEvents()
	if agy.Alive() {
		t.Fatal("expected agySession Alive()=false after close")
	}
	agy.closeEvents() // idempotent
	agy.emit(protocol.AgentEvent{Kind: "turn.completed", Status: "failed"})

	cdx := &codexSession{events: make(chan protocol.AgentEvent, 4)}
	cdx.closeEvents()
	if cdx.Alive() {
		t.Fatal("expected codexSession Alive()=false after close")
	}
	cdx.emit(protocol.AgentEvent{Kind: "turn.completed", Status: "failed"})

	cld := &claudeSession{events: make(chan protocol.AgentEvent, 4)}
	cld.closeEvents()
	if cld.Alive() {
		t.Fatal("expected claudeSession Alive()=false after close")
	}
	cld.emit(protocol.AgentEvent{Kind: "turn.completed", Status: "failed"})
}
