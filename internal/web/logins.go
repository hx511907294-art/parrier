package web

import (
	"net"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// Login is one successful login, shown on the remote access page.
type Login struct {
	At    int64  `json:"at"` // unix ms
	IP    string `json:"ip"`
	Via   string `json:"via"` // tunnel or direct
	Agent string `json:"agent,omitempty"`
}

const keepLogins = 100

type loginLog struct {
	dir string
	mu  sync.Mutex
}

func (l *loginLog) path() string { return filepath.Join(l.dir, "logins.json") }

// all returns the newest login first.
func (l *loginLog) all() []Login {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := []Login{}
	_ = readJSON(l.path(), &out)
	slices.Reverse(out)
	return out
}

func (l *loginLog) add(x Login) {
	l.mu.Lock()
	defer l.mu.Unlock()
	var list []Login
	_ = readJSON(l.path(), &list)
	list = append(list, x)
	if extra := len(list) - keepLogins; extra > 0 {
		list = list[extra:]
	}
	_ = writeJSON(l.path(), list) // a full disk must not lock the operator out
}

// loginFrom reads where a request came from. CF-Connecting-IP is believed only
// for a request that came through this dashboard's tunnel: from the cloudflared
// beside the server (loopback), for the tunnel's own host name.
func (s *Server) loginFrom(r *http.Request) Login {
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		ip = r.RemoteAddr
	}
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	x := Login{At: time.Now().UnixMilli(), IP: ip, Via: "direct", Agent: r.UserAgent()}
	if peer := net.ParseIP(ip); peer != nil && peer.IsLoopback() && s.tunnel.host() != "" && strings.EqualFold(host, s.tunnel.host()) {
		if cf := net.ParseIP(r.Header.Get("CF-Connecting-IP")); cf != nil {
			x.IP, x.Via = cf.String(), "tunnel"
		}
	}
	if len(x.Agent) > 200 {
		x.Agent = strings.ToValidUTF8(x.Agent[:200], "")
	}
	return x
}
