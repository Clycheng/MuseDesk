package relay

import (
	"encoding/json"
	"log"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	pingInterval   = 15 * time.Second
	pongWait       = 45 * time.Second
	writeWait      = 10 * time.Second
	maxMessageSize = 4 << 20 // 4 MiB max frame size
	sendBufferSize = 128
	ringBufferCap  = 200
)

type Peer struct {
	ID     string
	UserID string
	HostID string
	IsHost bool
	conn   *websocket.Conn
	send   chan []byte
	mu     sync.RWMutex
	closed bool
}

func NewPeer(id, userID, hostID string, isHost bool, conn *websocket.Conn) *Peer {
	return &Peer{
		ID:     id,
		UserID: userID,
		HostID: hostID,
		IsHost: isHost,
		conn:   conn,
		send:   make(chan []byte, sendBufferSize),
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

func (p *Peer) Close() {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.closed = true
	close(p.send)
	p.mu.Unlock()
	_ = p.conn.Close()
}

type hostState struct {
	peer   *Peer
	userID string
	ring   [][]byte
}

// Hub routes encrypted frames between connected hosts and authenticated browser clients.
// It never decrypts end-to-end encrypted payloads and strictly isolates users.
type Hub struct {
	mu      sync.RWMutex
	hosts   map[string]*hostState
	clients map[string]map[string]*Peer // hostID -> clientID -> Peer
	onHost  func(hostID string, online bool)
}

func NewHub(onHost func(hostID string, online bool)) *Hub {
	return &Hub{
		hosts:   map[string]*hostState{},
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
	st, ok := h.hosts[hostID]
	return ok && st.peer != nil
}

func (h *Hub) RegisterHost(p *Peer) {
	h.mu.Lock()
	if prev, ok := h.hosts[p.HostID]; ok && prev.peer != nil {
		prev.peer.Close()
	}
	st, ok := h.hosts[p.HostID]
	if !ok {
		st = &hostState{userID: p.UserID}
		h.hosts[p.HostID] = st
	}
	st.peer = p
	st.userID = p.UserID
	clients := h.snapshotClientsLocked(p.HostID)
	h.mu.Unlock()

	if h.onHost != nil {
		h.onHost(p.HostID, true)
	}
	notice, _ := json.Marshal(map[string]any{
		"v":      1,
		"type":   "host.status",
		"hostId": p.HostID,
		"ts":     time.Now().UnixMilli(),
		"body":   map[string]any{"online": true},
	})
	for _, c := range clients {
		c.Enqueue(notice)
	}
}

func (h *Hub) UnregisterHost(p *Peer) {
	h.mu.Lock()
	st, ok := h.hosts[p.HostID]
	if !ok || st.peer != p {
		h.mu.Unlock()
		return
	}
	st.peer = nil
	delete(h.hosts, p.HostID)
	clients := h.snapshotClientsLocked(p.HostID)
	h.mu.Unlock()

	if h.onHost != nil {
		h.onHost(p.HostID, false)
	}
	notice, _ := json.Marshal(map[string]any{
		"v":      1,
		"type":   "host.status",
		"hostId": p.HostID,
		"ts":     time.Now().UnixMilli(),
		"body":   map[string]any{"online": false},
	})
	for _, c := range clients {
		c.Enqueue(notice)
	}
}

func (h *Hub) DisconnectHost(hostID string) {
	h.mu.Lock()
	st, ok := h.hosts[hostID]
	var p *Peer
	if ok {
		p = st.peer
		delete(h.hosts, hostID)
	}
	clients := h.snapshotClientsLocked(hostID)
	delete(h.clients, hostID)
	h.mu.Unlock()

	if p != nil {
		p.Close()
	}
	for _, c := range clients {
		c.Close()
	}
}

func (h *Hub) RegisterClient(p *Peer, replay bool) {
	h.mu.Lock()
	if h.clients[p.HostID] == nil {
		h.clients[p.HostID] = map[string]*Peer{}
	}
	h.clients[p.HostID][p.ID] = p
	var buffered [][]byte
	online := false
	if st, ok := h.hosts[p.HostID]; ok {
		online = st.peer != nil
		if replay && len(st.ring) > 0 {
			buffered = make([][]byte, len(st.ring))
			copy(buffered, st.ring)
		}
	}
	h.mu.Unlock()

	statusMsg, _ := json.Marshal(map[string]any{
		"v":      1,
		"type":   "host.status",
		"hostId": p.HostID,
		"ts":     time.Now().UnixMilli(),
		"body":   map[string]any{"online": online},
	})
	p.Enqueue(statusMsg)
	for _, frame := range buffered {
		p.Enqueue(frame)
	}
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

func (h *Hub) ForwardFromHost(p *Peer, msg []byte) {
	h.mu.Lock()
	if st, ok := h.hosts[p.HostID]; ok {
		st.ring = append(st.ring, msg)
		if len(st.ring) > ringBufferCap {
			st.ring = st.ring[len(st.ring)-ringBufferCap:]
		}
	}
	clients := h.snapshotClientsLocked(p.HostID)
	h.mu.Unlock()

	for _, c := range clients {
		if !c.Enqueue(msg) {
			c.Close()
		}
	}
}

func (h *Hub) ForwardFromClient(p *Peer, msg []byte) bool {
	h.mu.RLock()
	st, ok := h.hosts[p.HostID]
	var hostPeer *Peer
	if ok && st.userID == p.UserID {
		hostPeer = st.peer
	}
	h.mu.RUnlock()

	if hostPeer == nil {
		errMsg, _ := json.Marshal(map[string]any{
			"v":      1,
			"type":   "error",
			"hostId": p.HostID,
			"ts":     time.Now().UnixMilli(),
			"body":   map[string]any{"code": "host_offline", "message": "host is currently offline"},
		})
		p.Enqueue(errMsg)
		return false
	}
	return hostPeer.Enqueue(msg)
}

func (h *Hub) BroadcastToUserHosts(userID string, payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	h.mu.RLock()
	var targets []*Peer
	for _, st := range h.hosts {
		if st.userID == userID && st.peer != nil {
			targets = append(targets, st.peer)
		}
	}
	h.mu.RUnlock()
	for _, p := range targets {
		p.Enqueue(raw)
	}
}

func (h *Hub) snapshotClientsLocked(hostID string) []*Peer {
	m := h.clients[hostID]
	if len(m) == 0 {
		return nil
	}
	out := make([]*Peer, 0, len(m))
	for _, c := range m {
		out = append(out, c)
	}
	return out
}

// ServePeer runs read and write loops for a WebSocket peer until disconnect.
func (h *Hub) ServePeer(p *Peer, onMessage func([]byte)) {
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(pingInterval)
		defer ticker.Stop()
		for {
			select {
			case msg, ok := <-p.send:
				_ = p.conn.SetWriteDeadline(time.Now().Add(writeWait))
				if !ok {
					_ = p.conn.WriteMessage(websocket.CloseMessage, []byte{})
					return
				}
				if err := p.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
					return
				}
			case <-ticker.C:
				_ = p.conn.SetWriteDeadline(time.Now().Add(writeWait))
				if err := p.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
					return
				}
			}
		}
	}()

	p.conn.SetReadLimit(maxMessageSize)
	_ = p.conn.SetReadDeadline(time.Now().Add(pongWait))
	p.conn.SetPongHandler(func(string) error {
		return p.conn.SetReadDeadline(time.Now().Add(pongWait))
	})

	for {
		_, msg, err := p.conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseNormalClosure, websocket.CloseNoStatusReceived) {
				log.Printf("ws peer %s closed: %v", p.ID, err)
			}
			break
		}
		onMessage(msg)
	}
	p.Close()
	<-done
}
