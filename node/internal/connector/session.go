package connector

import (
	"context"
	"errors"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

func (c *Connector) resolveSessionTimings() (pingInterval, pongWait, writeWait time.Duration) {
	pingInterval = c.pingInterval
	if pingInterval <= 0 {
		pingInterval = defaultPingInterval
	}
	pongWait = c.pongWait
	if pongWait <= 0 {
		pongWait = defaultPongWait
	}
	writeWait = c.writeWait
	if writeWait <= 0 {
		writeWait = defaultWriteWait
	}
	return pingInterval, pongWait, writeWait
}

func readWriteErrOrFallback(writeErrCh <-chan error, fallback error) error {
	select {
	case werr := <-writeErrCh:
		return werr
	default:
		return fallback
	}
}

func (c *Connector) connectOnceTracked(ctx context.Context) (bool, time.Duration, error) {
	target, err := c.wsURL()
	if err != nil {
		return false, 0, err
	}
	hdr := http.Header{
		"Authorization": []string{"Bearer " + c.cfg.DeviceToken},
	}
	conn, resp, err := c.dialRelay(ctx, target, hdr)
	if err != nil {
		if resp != nil {
			return false, 0, &dialHTTPError{target: target, statusCode: resp.StatusCode, err: err}
		}
		return false, 0, err
	}
	connectedAt := time.Now()
	log.Printf("connected to MuseDesk relay: %s", target)

	pingInterval, pongWait, writeWait := c.resolveSessionTimings()

	c.mu.Lock()
	c.conn = conn
	c.mu.Unlock()

	if drained := c.drainSendQueue(); drained > 0 {
		log.Printf("connector drained %d stale queued envelope(s) on fresh connection", drained)
	}

	connDone := make(chan struct{})
	writerDone := make(chan struct{})
	writeErrCh := make(chan error, 1)
	var readDeadlineMu sync.Mutex
	var writeDrainDeadline time.Time

	extendReadDeadline := func() error {
		readDeadlineMu.Lock()
		defer readDeadlineMu.Unlock()
		if !writeDrainDeadline.IsZero() {
			return conn.SetReadDeadline(writeDrainDeadline)
		}
		return conn.SetReadDeadline(time.Now().Add(pongWait))
	}
	armWriteFailureDrain := func() {
		readDeadlineMu.Lock()
		defer readDeadlineMu.Unlock()
		if writeDrainDeadline.IsZero() {
			writeDrainDeadline = time.Now().Add(200 * time.Millisecond)
		}
		_ = conn.SetReadDeadline(writeDrainDeadline)
	}

	defer func() {
		close(connDone)
		_ = conn.Close()
		<-writerDone
		c.mu.Lock()
		if c.conn == conn {
			c.conn = nil
		}
		c.mu.Unlock()
	}()

	if c.onConnect != nil {
		go c.onConnect()
	}

	go func() {
		defer close(writerDone)
		c.runWriterLoop(ctx, conn, connDone, writeErrCh, armWriteFailureDrain, pingInterval, writeWait)
	}()

	conn.SetReadLimit(maxReadMessageSize)
	_ = extendReadDeadline()
	conn.SetPongHandler(func(string) error {
		return extendReadDeadline()
	})

	for {
		_, msg, err := conn.ReadMessage()
		if err != nil {
			dur := time.Since(connectedAt)
			if isCloseMessageTooBig(err) {
				return true, dur, err
			}
			return true, dur, readWriteErrOrFallback(writeErrCh, err)
		}
		if c.onMessage != nil {
			c.onMessage(msg)
		}
		readDeadlineMu.Lock()
		drainAt := writeDrainDeadline
		readDeadlineMu.Unlock()
		if !drainAt.IsZero() && !time.Now().Before(drainAt) {
			return true, time.Since(connectedAt), readWriteErrOrFallback(writeErrCh, errors.New("writer failed during drain"))
		}
		_ = extendReadDeadline()
	}
}

func (c *Connector) runWriterLoop(
	ctx context.Context,
	conn *websocket.Conn,
	connDone <-chan struct{},
	writeErrCh chan<- error,
	armWriteFailureDrain func(),
	pingInterval time.Duration,
	writeWait time.Duration,
) {
	ticker := time.NewTicker(pingInterval)
	defer ticker.Stop()
	failWrite := func(werr error) {
		select {
		case writeErrCh <- werr:
		default:
		}
		// Give the reader loop a brief bounded window to drain any peer Close control frame
		// (e.g. RFC 6455 1009 CloseMessageTooBig) already in the TCP receive buffer instead
		// of aborting ReadMessage immediately with "use of closed network connection".
		armWriteFailureDrain()
	}
	for {
		select {
		case <-ctx.Done():
			_ = conn.Close()
			return
		case <-connDone:
			return
		default:
		}
		select {
		case <-ctx.Done():
			_ = conn.Close()
			return
		case <-connDone:
			return
		case msg := <-c.sendCh:
			_ = conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				failWrite(err)
				return
			}
		case <-ticker.C:
			_ = conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				failWrite(err)
				return
			}
		}
	}
}
