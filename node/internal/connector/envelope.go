package connector

import (
	"encoding/json"
	"fmt"
	"log"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func envelopeSizeLimit(envType string) int {
	switch envType {
	case "fs.readFile.chunk", "fs.readFile.result", "fs.readImage.result":
		return maxMediaEnvelopeBytes
	default:
		return maxControlEnvelopeBytes
	}
}

func (c *Connector) drainSendQueue() int {
	drained := 0
	for {
		select {
		case <-c.sendCh:
			drained++
		default:
			return drained
		}
	}
}

func (c *Connector) SendEnvelope(env protocol.Envelope) {
	b, err := json.Marshal(env)
	if err != nil {
		return
	}
	limit := envelopeSizeLimit(env.Type)
	if len(b) > limit {
		log.Printf("connector blocked oversized %s envelope (%d bytes > %d limit)", env.Type, len(b), limit)
		if env.Type == "envelope.oversized" {
			return
		}
		hostID := env.HostID
		if hostID == "" && c.cfg != nil {
			hostID = c.cfg.HostID
		}
		errEnv := protocol.Envelope{
			V:        protocol.ProtocolVersion,
			ID:       fmt.Sprintf("oversized_%d", time.Now().UnixNano()),
			Type:     "envelope.oversized",
			HostID:   hostID,
			ThreadID: env.ThreadID,
			AgentID:  env.AgentID,
			TS:       time.Now().UnixMilli(),
			Body: map[string]any{
				"originalType": env.Type,
				"sizeBytes":    len(b),
				"limitBytes":   limit,
				"message":      fmt.Sprintf("envelope %s (%d bytes) exceeded limit (%d bytes) and was blocked to protect connection", env.Type, len(b), limit),
			},
		}
		if errBytes, merr := json.Marshal(errEnv); merr == nil {
			select {
			case c.sendCh <- errBytes:
			default:
				log.Printf("connector send buffer full, dropping envelope.oversized for %s", env.Type)
			}
		}
		return
	}
	select {
	case c.sendCh <- b:
	default:
		log.Printf("connector send buffer full, dropping %s", env.Type)
	}
}
