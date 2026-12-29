package relay

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	pingInterval   = 20 * time.Second
	pongWait       = 60 * time.Second
	writeWait      = 30 * time.Second
	maxMessageSize = 16 << 20
	sendBufferSize = 256
)

type Peer struct {
	ID               string
	HostID           string
	IsHost           bool
	conn             *websocket.Conn
	send             chan []byte
	stopCh           chan struct{}
	mu               sync.RWMutex
	closed           bool
	closePayload     []byte
	disconnectCode   string
	disconnectReason string
}

// SetDisconnectInfo records the first diagnostic disconnect reason on this peer.
func (p *Peer) SetDisconnectInfo(code, reason string) {
	p.mu.Lock()
	if p.disconnectCode == "" {
		p.disconnectCode = code
		p.disconnectReason = reason
	}
	p.mu.Unlock()
}

// DisconnectInfo returns any recorded diagnostic disconnect code and reason.
func (p *Peer) DisconnectInfo() (string, string) {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.disconnectCode, p.disconnectReason
}

func NewPeer(id, hostID string, isHost bool, conn *websocket.Conn) *Peer {
	return &Peer{
		ID:     id,
		HostID: hostID,
		IsHost: isHost,
		conn:   conn,
		send:   make(chan []byte, sendBufferSize),
		stopCh: make(chan struct{}),
	}
}

func (p *Peer) Enqueue(msg []byte) bool {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if p.closed {
		return false
	}
	select {
	case p.send <- msg:
		return true
	default:
		return false
	}
}

func (p *Peer) beginClose(closePayload []byte) bool {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return false
	}
	p.closed = true
	p.closePayload = closePayload
	close(p.stopCh)
	p.mu.Unlock()
	return true
}

// CloseWithCode asks the single writer goroutine in ServePeer to emit a
// standard RFC 6455 close control frame before tearing down the socket.
func (p *Peer) CloseWithCode(code int, text string) {
	p.beginClose(websocket.FormatCloseMessage(code, text))
}

func (p *Peer) Close() {
	if p.beginClose(nil) {
		_ = p.conn.Close()
	}
}

// Hub relays JSON envelopes between paired local hosts and authenticated Web/Mobile clients.
type Hub struct {
	mu        sync.RWMutex
	hosts     map[string]*Peer
	clients   map[string]map[string]*Peer // hostID -> clientID -> Peer
	onHost    func(hostID string, online bool)
	readLimit int64
}

func (h *Hub) effectiveReadLimit() int64 {
	if h.readLimit > 0 {
		return h.readLimit
	}
	return maxMessageSize
}

func NewHub(onHost func(hostID string, online bool)) *Hub {
	return &Hub{
		hosts:   map[string]*Peer{},
		clients: map[string]map[string]*Peer{},
		onHost:  onHost,
	}
}

func (h *Hub) OnlineHostCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.hosts)
}

func (h *Hub) IsHostOnline(hostID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.hosts[hostID] != nil
}

func (h *Hub) snapshotClientsLocked(hostID string) []*Peer {
	m := h.clients[hostID]
	out := make([]*Peer, 0, len(m))
	for _, c := range m {
		out = append(out, c)
	}
	return out
}

func (h *Hub) RegisterHost(p *Peer) {
	h.mu.Lock()
	if prev := h.hosts[p.HostID]; prev != nil {
		prev.SetDisconnectInfo("replaced_by_new_conn", "replaced by new host connection")
		prev.Close()
	}
	h.hosts[p.HostID] = p
	clients := h.snapshotClientsLocked(p.HostID)
	h.mu.Unlock()

	if h.onHost != nil {
		h.onHost(p.HostID, true)
	}
	notice, _ := json.Marshal(map[string]any{
		"v": 1, "type": "host.status", "hostId": p.HostID, "ts": time.Now().UnixMilli(),
		"body": map[string]any{"online": true},
	})
	for _, c := range clients {
		c.Enqueue(notice)
	}
}

func (h *Hub) UnregisterHost(p *Peer) {
	h.mu.Lock()
	if h.hosts[p.HostID] != p {
		h.mu.Unlock()
		return
	}
	delete(h.hosts, p.HostID)
	clients := h.snapshotClientsLocked(p.HostID)
	h.mu.Unlock()

	if h.onHost != nil {
		h.onHost(p.HostID, false)
	}
	code, reason := p.DisconnectInfo()
	body := map[string]any{"online": false}
	if code != "" {
		body["disconnectCode"] = code
	}
	if reason != "" {
		body["disconnectReason"] = reason
	}
	notice, _ := json.Marshal(map[string]any{
		"v": 1, "type": "host.status", "hostId": p.HostID, "ts": time.Now().UnixMilli(),
		"body": body,
	})
	for _, c := range clients {
		c.Enqueue(notice)
	}
}

// DisconnectHost removes the host peer and all attached clients for hostID from
// the hub, releases the mutex, and closes every connection safely.
func (h *Hub) DisconnectHost(hostID string) {
	h.mu.Lock()
	hostPeer := h.hosts[hostID]
	delete(h.hosts, hostID)
	clients := h.snapshotClientsLocked(hostID)
	delete(h.clients, hostID)
	h.mu.Unlock()

	if hostPeer != nil {
		hostPeer.Close()
	}
	for _, c := range clients {
		c.Close()
	}
}

func (h *Hub) RegisterClient(p *Peer) {
	h.mu.Lock()
	if h.clients[p.HostID] == nil {
		h.clients[p.HostID] = map[string]*Peer{}
	}
	h.clients[p.HostID][p.ID] = p
	online := h.hosts[p.HostID] != nil
	h.mu.Unlock()

	notice, _ := json.Marshal(map[string]any{
		"v": 1, "type": "host.status", "hostId": p.HostID, "ts": time.Now().UnixMilli(),
		"body": map[string]any{"online": online},
	})
	p.Enqueue(notice)
}

func (h *Hub) UnregisterClient(p *Peer) {
	h.mu.Lock()
	if m := h.clients[p.HostID]; m != nil {
		delete(m, p.ID)
		if len(m) == 0 {
			delete(h.clients, p.HostID)
		}
	}
	h.mu.Unlock()
}

func (h *Hub) BroadcastToClients(hostID string, payload []byte) {
	h.mu.RLock()
	clients := h.snapshotClientsLocked(hostID)
	h.mu.RUnlock()
	for _, c := range clients {
		c.Enqueue(payload)
	}
}

func (h *Hub) SendToHost(hostID string, payload []byte) bool {
	h.mu.RLock()
	host := h.hosts[hostID]
	h.mu.RUnlock()
	if host == nil {
		return false
	}
	return host.Enqueue(payload)
}

func (h *Hub) BroadcastToAllHosts(payload []byte) {
	h.mu.RLock()
	list := make([]*Peer, 0, len(h.hosts))
	for _, hp := range h.hosts {
		list = append(list, hp)
	}
	h.mu.RUnlock()
	for _, hp := range list {
		hp.Enqueue(payload)
	}
}

func readMessageWithLimit(conn *websocket.Conn, limit int64) ([]byte, error) {
	_, r, err := conn.NextReader()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		return io.ReadAll(r)
	}
	msg, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(msg)) > limit {
		return nil, websocket.ErrReadLimit
	}
	return msg, nil
}

func (h *Hub) ServePeer(p *Peer, onMessage func(p *Peer, raw []byte)) {
	writerDone := make(chan struct{})
	defer func() {
		if p.IsHost {
			h.UnregisterHost(p)
		} else {
			h.UnregisterClient(p)
		}
		p.Close()
		<-writerDone
	}()

	go func() {
		defer close(writerDone)
		ticker := time.NewTicker(pingInterval)
		defer ticker.Stop()
		for {
			select {
			case <-p.stopCh:
				p.mu.RLock()
				closePayload := p.closePayload
				p.mu.RUnlock()
				if len(closePayload) > 0 {
					_ = p.conn.WriteControl(websocket.CloseMessage, closePayload, time.Now().Add(2*time.Second))
				} else {
					_ = p.conn.SetWriteDeadline(time.Now().Add(2 * time.Second))
					_ = p.conn.WriteMessage(websocket.CloseMessage, nil)
				}
				_ = p.conn.Close()
				return
			default:
			}
			select {
			case <-p.stopCh:
				p.mu.RLock()
				closePayload := p.closePayload
				p.mu.RUnlock()
				if len(closePayload) > 0 {
					_ = p.conn.WriteControl(websocket.CloseMessage, closePayload, time.Now().Add(2*time.Second))
				} else {
					_ = p.conn.SetWriteDeadline(time.Now().Add(2 * time.Second))
					_ = p.conn.WriteMessage(websocket.CloseMessage, nil)
				}
				_ = p.conn.Close()
				return
			case msg := <-p.send:
				_ = p.conn.SetWriteDeadline(time.Now().Add(writeWait))
				if err := p.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
					recordWriteDisconnect(p, err)
					p.Close()
					return
				}
			case <-ticker.C:
				_ = p.conn.SetWriteDeadline(time.Now().Add(writeWait))
				if err := p.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
					recordWriteDisconnect(p, err)
					p.Close()
					return
				}
			}
		}
	}()

	limit := h.effectiveReadLimit()
	_ = p.conn.SetReadDeadline(time.Now().Add(pongWait))
	p.conn.SetPongHandler(func(string) error {
		return p.conn.SetReadDeadline(time.Now().Add(pongWait))
	})

	for {
		raw, err := readMessageWithLimit(p.conn, limit)
		if err != nil {
			if errors.Is(err, websocket.ErrReadLimit) {
				p.SetDisconnectInfo("frame_too_large", "frame_limit_exceeded")
				slog.Warn("ws peer closed: read limit exceeded", "peerId", p.ID, "hostId", p.HostID, "isHost", p.IsHost, "limitBytes", limit)
				p.CloseWithCode(websocket.CloseMessageTooBig, "frame_limit_exceeded")
			} else if !websocket.IsCloseError(err, websocket.CloseNormalClosure, websocket.CloseGoingAway) {
				slog.Debug("ws peer closed", "peerId", p.ID, "err", err)
			}
			return
		}
		_ = p.conn.SetReadDeadline(time.Now().Add(pongWait))
		if onMessage != nil {
			onMessage(p, raw)
		}
	}
}

func recordWriteDisconnect(p *Peer, err error) {
	var ne net.Error
	if errors.As(err, &ne) && ne.Timeout() {
		p.SetDisconnectInfo("write_timeout", "relay write timeout")
	}
}
