package main

import (
	"fmt"
	"net/http"
	"time"
)

const eventsPath = "/api/v1/events"

// Leave room for normal sync traffic even if clients forget to disconnect.
var streamSlots = make(chan struct{}, 1500)

// Renew the proxy's deadline on each event or heartbeat without disabling
// timeouts for stalled downstream clients. ReverseProxy flushes SSE immediately.
type eventWriter struct{ http.ResponseWriter }

func (w eventWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w eventWriter) Write(p []byte) (int, error) {
	_ = http.NewResponseController(w.ResponseWriter).SetWriteDeadline(time.Now().Add(45 * time.Second))
	return w.ResponseWriter.Write(p)
}

// A slow listener never blocks a commit. An event is just a hint: the client
// always reads the authoritative head and uses the normal sync protocol.
func (s *store) events(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.WriteHeader(405)
		return
	}
	select {
	case streamSlots <- struct{}{}:
		defer func() { <-streamSlots }()
	default:
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	s.mu.Lock()
	if s.listeners >= 32 {
		s.mu.Unlock()
		w.WriteHeader(429)
		return
	}
	s.listeners++
	s.mu.Unlock()
	defer func() { s.mu.Lock(); s.listeners--; s.mu.Unlock() }()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store, no-transform")
	w.Header().Set("X-Accel-Buffering", "no")
	rc := http.NewResponseController(w)
	pulse := time.NewTicker(25 * time.Second)
	defer pulse.Stop()
	var changed <-chan struct{}
	for {
		s.mu.Lock()
		if s.changed == nil {
			s.changed = make(chan struct{})
		}
		rev, next := s.head.Rev, s.changed
		s.mu.Unlock()
		if s.authorized != nil && !s.authorized(r) {
			return
		}
		_ = rc.SetWriteDeadline(time.Now().Add(45 * time.Second))
		msg := ": ping\n\n"
		if changed != next {
			msg = fmt.Sprintf("data: %d\n\n", rev)
			changed = next
		}
		if _, err := fmt.Fprint(w, msg); err != nil || rc.Flush() != nil {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-changed:
		case <-pulse.C:
		}
	}
}
