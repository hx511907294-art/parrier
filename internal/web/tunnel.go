package web

import (
	"bufio"
	"errors"
	"net"
	"net/mail"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Remote is how the dashboard may be reached from other machines.
type Remote struct {
	AllowedHosts []string `json:"allowed_hosts"`
	Mode         string   `json:"mode"` // "", quick or named: the tunnel to keep open
	AllowedMail  string   `json:"allowed_mail"`
	Token        string   `json:"token"`
	Hostname     string   `json:"hostname"`
}

var hostName = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`)

func (r *Remote) normalize() error {
	hosts := []string{}
	for _, h := range r.AllowedHosts {
		if h = strings.ToLower(strings.TrimSpace(h)); h == "" {
			continue
		}
		if !hostName.MatchString(h) {
			return errors.New(h + " is not a host name (use dashboard.example.com)")
		}
		hosts = append(hosts, h)
	}
	r.AllowedHosts = hosts
	r.Hostname = strings.ToLower(strings.TrimSpace(r.Hostname))
	r.Token, r.AllowedMail = strings.TrimSpace(r.Token), strings.TrimSpace(r.AllowedMail)
	switch r.Mode {
	case "":
	case "quick":
		if a, err := mail.ParseAddress(r.AllowedMail); r.AllowedMail != "" && (err != nil || a.Address != r.AllowedMail) {
			return errors.New("that email address is not valid")
		}
	case "named":
		if r.Token == "" || !hostName.MatchString(r.Hostname) {
			return errors.New("a named tunnel needs its token and its public host name")
		}
	default:
		return errors.New("unknown tunnel mode")
	}
	return nil
}

// TunnelStatus is what the settings page shows.
type TunnelStatus struct {
	Available bool   `json:"available"` // cloudflared is installed
	State     string `json:"state"`     // off, connecting, on, failed
	URL       string `json:"url,omitempty"`
	Error     string `json:"error,omitempty"`
}

// tunnel runs one cloudflared process.
type tunnel struct {
	dir, bin, origin string

	mu     sync.Mutex
	cmd    *exec.Cmd
	done   chan struct{}
	status TunnelStatus
}

func (t *tunnel) path() string { return filepath.Join(t.dir, "remote.json") }

func (t *tunnel) settings() Remote {
	r := Remote{AllowedHosts: []string{}}
	_ = readJSON(t.path(), &r)
	return r
}

func (t *tunnel) current() TunnelStatus {
	t.mu.Lock()
	defer t.mu.Unlock()
	s := t.status
	_, err := exec.LookPath(t.bin)
	s.Available = err == nil
	if s.State == "" {
		s.State = "off"
	}
	return s
}

// host is the tunnel's public host name, "" when there is none.
func (t *tunnel) host() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimPrefix(t.status.URL, "https://")
}

var quickURL = regexp.MustCompile(`https://[a-z0-9-]+\.trycloudflare\.com`)

func (t *tunnel) start(r Remote) error {
	t.stop()
	args := []string{"tunnel", "--no-autoupdate"}
	env := cloudflaredEnv()
	status := TunnelStatus{State: "connecting"}
	if r.Mode == "named" {
		args = append(args, "run")
		env = append(env, "TUNNEL_TOKEN="+r.Token) // argv is visible to other processes
		status.URL = "https://" + r.Hostname
	} else {
		args = append(args, "--url", t.origin)
		if r.AllowedMail != "" {
			args = append(args, "--allowed-mail", r.AllowedMail)
		}
	}
	cmd := exec.Command(t.bin, args...)
	cmd.Env = env
	out, err := cmd.StderrPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return errors.New("cloudflared could not be started: " + err.Error())
	}
	done := make(chan struct{})
	t.mu.Lock()
	t.cmd, t.done, t.status = cmd, done, status
	t.mu.Unlock()
	go func() {
		defer close(done)
		last := ""
		lines := bufio.NewScanner(out)
		for lines.Scan() {
			line := lines.Text()
			if strings.Contains(line, " ERR ") {
				last = line
			}
			t.mu.Lock()
			if u := quickURL.FindString(line); u != "" && r.Mode != "named" && u != "https://api.trycloudflare.com" {
				t.status.URL = u
			}
			if strings.Contains(line, "Registered tunnel connection") {
				t.status.State = "on"
			}
			t.mu.Unlock()
		}
		_ = cmd.Wait()
		t.mu.Lock()
		if t.cmd == cmd { // not stopped on purpose
			if last == "" {
				last = "cloudflared stopped"
			}
			t.cmd, t.status = nil, TunnelStatus{State: "failed", Error: last}
		}
		t.mu.Unlock()
	}()
	return nil
}

func (t *tunnel) stop() {
	t.mu.Lock()
	cmd, done := t.cmd, t.done
	t.cmd, t.status = nil, TunnelStatus{}
	t.mu.Unlock()
	if cmd == nil {
		return
	}
	_ = cmd.Process.Kill()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
	}
}

// cloudflaredEnv passes only what a network client needs, no Parrier setting.
func cloudflaredEnv() []string {
	var env []string
	for _, k := range []string{"PATH", "HOME", "TMPDIR", "SYSTEMROOT", "TEMP", "HTTPS_PROXY", "NO_PROXY", "SSL_CERT_FILE"} {
		if v, ok := os.LookupEnv(k); ok {
			env = append(env, k+"="+v)
		}
	}
	return env
}

// hostAllowed is the DNS rebinding check. An attacker's page can point its own
// name at this server, but it cannot use an IP address, localhost or a name the
// operator chose.
func hostAllowed(host string, allowed []string) bool {
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.ToLower(strings.Trim(host, "[]"))
	if host == "localhost" || net.ParseIP(host) != nil {
		return true
	}
	for _, a := range allowed {
		if a != "" && host == a {
			return true
		}
	}
	return false
}
