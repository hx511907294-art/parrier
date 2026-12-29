package web

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"parrier/internal/events"
	"parrier/internal/launch"
	"parrier/internal/llm"
	"parrier/internal/report"
)

const (
	testPassword = "correct horse battery"
	testKey      = "sk-test-secret-key-0001"
	fakeEnv      = "PARRIER_WEB_TEST_FAKE"
)

// The test binary doubles as the engine and as cloudflared.
func TestMain(m *testing.M) {
	switch os.Getenv(fakeEnv) {
	case "engine":
		if len(os.Args) > 1 && os.Args[1] == "mcp-probe" {
			fakeProbe(os.Args[2:])
			os.Exit(0)
		}
		fakeEngine(os.Args[1:])
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func flagValue(args []string, name string) string {
	if i := slices.Index(args, name); i >= 0 && i+1 < len(args) {
		return args[i+1]
	}
	return ""
}

// fakeEngine speaks the run directory and control contract: it asks for one
// approval, records a finding, and finishes on seize.
func fakeEngine(args []string) {
	dir := flagValue(args, "--resume")
	resumed := dir != ""
	if !resumed {
		dir = filepath.Join(flagValue(args, "--output"), flagValue(args, "--run-name"))
	}
	_ = os.WriteFile(filepath.Join(dir, "args.txt"), []byte(strings.Join(args, "\n")), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "env.txt"), []byte(strings.Join(os.Environ(), "\n")), 0o644)
	rec, err := report.ReadRunRecord(dir)
	if err != nil {
		rec = report.NewRunRecord("id", filepath.Base(dir), []report.TargetInfo{{Type: "web", Original: flagValue(args, "-t")}}, flagValue(args, "--scan-mode"), "", false, time.Now())
	}
	rec.Status = "running"
	_ = report.WriteRunRecord(dir, rec)
	tok, _ := report.SelfCreationToken()
	host, _ := os.Hostname()
	_ = report.WriteEngineFile(dir, report.EngineFile{PID: os.Getpid(), Created: tok, Host: host})
	log, _ := os.OpenFile(filepath.Join(dir, launch.EventsFileName), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	seq := uint64(0)
	emit := func(e *events.Event) {
		seq++
		line, _ := e.MarshalLine("id", seq)
		_, _ = log.Write(append(line, '\n'))
	}
	if !resumed {
		emit(events.NewRunStarted("id", flagValue(args, "-t"), "m", "lite", time.Now().UnixMilli()))
	}
	emit(events.NewStatus(events.StatusLive))
	emit(events.NewAgentStarted("lead", "lead", "m"))
	emit(events.NewAgentStarted("recon", "recon", "m", "lead"))
	emit(&events.Event{Type: "finding_recorded", ID: "F1", Title: "SQL injection <b>", Severity: "high"})
	emit(&events.Event{Type: "decision_requested", ID: "op-1", Agent: "recon", Tool: "sqlmap", Args: map[string]any{"url": "http://t.test"}, Text: "run sqlmap", Risk: "active"})
	in := bufio.NewScanner(os.Stdin)
	for in.Scan() {
		var v launch.ControlVerb
		_ = json.Unmarshal(in.Bytes(), &v)
		f, _ := os.OpenFile(filepath.Join(dir, "controls.txt"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		fmt.Fprintln(f, in.Text())
		f.Close()
		switch v.Type {
		case "decision":
			emit(events.NewDecisionResolved(v.ID, v.Decision, v.Scope, "operator"))
		case "pause":
			emit(events.NewStatus(events.StatusPaused))
		case "seize":
			rec.Finish("stopped", time.Now())
			_ = report.WriteRunRecord(dir, rec)
			emit(events.NewRunFinished("seized", v.Reason, 1, nil))
			_ = os.Remove(filepath.Join(dir, report.EngineFileName))
			return
		}
	}
}

type bench struct {
	t       *testing.T
	s       *Server
	runs    string
	state   string
	cookies []*http.Cookie
}

func newBench(t *testing.T, maxRuns int) *bench {
	t.Helper()
	t.Setenv(fakeEnv, "engine")
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	b := &bench{t: t, runs: filepath.Join(root, "runs"), state: filepath.Join(root, "home", "web")}
	targets := filepath.Join(root, "targets")
	for _, d := range []string{b.runs, targets} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(targets, "app.apk"), []byte("PK"), 0o644); err != nil {
		t.Fatal(err)
	}
	b.s, err = New(Options{StateDir: b.state, ProvidersPath: filepath.Join(root, "home", "providers.json"), ProxyPath: filepath.Join(root, "home", "proxies.json"),
		RunsDir: b.runs, TargetsDir: targets, MaxRuns: maxRuns, EngineBin: exe, CloudflaredBin: filepath.Join(root, "missing"), Origin: "http://127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	b.s.models = func(context.Context, string, string, llm.Protocol) ([]string, error) { return []string{"m", "m2"}, nil }
	b.s.removeContainer = func(string) {} // hermetic: never the host's docker
	t.Cleanup(func() {
		b.s.runs.mu.Lock()
		kids := b.s.runs.children
		b.s.runs.queue = nil
		b.s.runs.mu.Unlock()
		for _, c := range kids {
			if c.sup != nil {
				_ = c.sup.Seize()
				<-c.sup.Wait()
			}
		}
	})
	return b
}

func (b *bench) do(method, path string, body any, edit ...func(*http.Request)) *httptest.ResponseRecorder {
	b.t.Helper()
	raw := []byte{}
	if body != nil {
		raw, _ = json.Marshal(body)
	}
	r := httptest.NewRequest(method, "http://localhost:8787"+path, bytes.NewReader(raw))
	for _, c := range b.cookies {
		r.AddCookie(c)
	}
	for _, e := range edit {
		e(r)
	}
	w := httptest.NewRecorder()
	b.s.ServeHTTP(w, r)
	return w
}

func (b *bench) ok(method, path string, body any, into any) {
	b.t.Helper()
	w := b.do(method, path, body)
	if w.Code != http.StatusOK {
		b.t.Fatalf("%s %s = %d %s", method, path, w.Code, w.Body)
	}
	if into != nil {
		if err := json.Unmarshal(w.Body.Bytes(), into); err != nil {
			b.t.Fatal(err)
		}
	}
}

// signIn sets the password and adds a provider.
func (b *bench) signIn() {
	b.t.Helper()
	code, err := b.s.auth.setupCode()
	if err != nil {
		b.t.Fatal(err)
	}
	w := b.do("POST", "/api/setup", map[string]string{"password": testPassword, "code": code})
	if w.Code != http.StatusOK {
		b.t.Fatalf("setup = %d %s", w.Code, w.Body)
	}
	b.cookies = w.Result().Cookies()
	b.ok("POST", "/api/settings/providers", map[string]any{"label": "Test", "protocol": "openai", "base_url": "https://llm.invalid/v1", "key": testKey, "default_model": "m"}, nil)
}

func (b *bench) launchBody() Launch {
	return Launch{Target: "https://shop.lab.test", ScanMode: "quick", Coverage: "light", Posture: "balanced", Privacy: true, Provider: "test"}
}

func (b *bench) row(name string) Row {
	b.t.Helper()
	b.s.runs.tick()
	r, _ := b.s.runs.get(name)
	return r
}

func (b *bench) waitState(name, state string) Row {
	b.t.Helper()
	var r Row
	for end := time.Now().Add(15 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if r = b.row(name); r.State == state {
			return r
		}
	}
	b.t.Fatalf("run %s is %q (%s), want %q", name, r.State, r.Error, state)
	return r
}

func TestEveryRouteNeedsASession(t *testing.T) {
	b := newBench(t, 1)
	for _, p := range []string{"/api/runs", "/api/settings", "/api/notifications", "/api/runs/x/events", "/api/nope"} {
		if w := b.do("GET", p, nil); w.Code != http.StatusUnauthorized {
			t.Errorf("GET %s without a session = %d", p, w.Code)
		}
	}
	for _, p := range []string{"/api/runs", "/api/password", "/api/settings/providers", "/api/settings/notify/test"} {
		if w := b.do("POST", p, map[string]string{}); w.Code != http.StatusUnauthorized {
			t.Errorf("POST %s without a session = %d", p, w.Code)
		}
	}
}

func TestSetupIsLocalAndHappensOnce(t *testing.T) {
	b := newBench(t, 1)
	code, err := b.s.auth.setupCode()
	if err != nil {
		t.Fatal(err)
	}
	first := map[string]string{"password": testPassword, "code": code}
	for name, edit := range map[string]func(*http.Request){
		"network address": func(r *http.Request) { r.Host = "192.168.0.10:8787" },
		"tunnel":          func(r *http.Request) { r.Header.Set("CF-Connecting-IP", "203.0.113.9") },
		"reverse proxy":   func(r *http.Request) { r.Header.Set("X-Forwarded-Host", "dash.example.com") },
	} {
		if w := b.do("POST", "/api/setup", first, edit); w.Code != http.StatusForbidden {
			t.Fatalf("setup through a %s = %d", name, w.Code)
		}
	}
	if w := b.do("POST", "/api/setup", map[string]string{"password": "short", "code": code}); w.Code != http.StatusBadRequest {
		t.Fatalf("setup with a weak password = %d", w.Code)
	}
	b.signIn()
	if w := b.do("POST", "/api/setup", first); w.Code != http.StatusBadRequest {
		t.Fatalf("second setup = %d", w.Code)
	}
	c := b.cookies[0]
	if !c.HttpOnly || c.SameSite != http.SameSiteStrictMode {
		t.Errorf("weak cookie: %+v", c)
	}
	// Changing the password closes the other sessions.
	old := b.cookies
	w := b.do("POST", "/api/password", map[string]string{"current": testPassword, "next": "another long password"})
	if w.Code != http.StatusOK {
		t.Fatal(w.Body)
	}
	if w := b.do("GET", "/api/runs", nil); w.Code != http.StatusUnauthorized {
		t.Errorf("old session after a password change = %d (cookies %v)", w.Code, old)
	}
	b.cookies = w.Result().Cookies()
	b.ok("GET", "/api/runs", nil, nil)
	b.ok("POST", "/api/logout", map[string]string{}, nil)
	if w := b.do("GET", "/api/runs", nil); w.Code != http.StatusUnauthorized {
		t.Errorf("after logout = %d", w.Code)
	}
}

func TestLoginLimit(t *testing.T) {
	a := newAuth(t.TempDir())
	now := time.Now()
	a.now = func() time.Time { return now }
	if err := a.setPassword(testPassword); err != nil {
		t.Fatal(err)
	}
	for range failPerClient {
		if err := a.check("1.1.1.1", ""); err != errBadPassword {
			t.Fatal(err)
		}
	}
	if err := a.check("1.1.1.1", testPassword); err != errTooMany {
		t.Errorf("sixth attempt = %v", err)
	}
	if err := a.check("2.2.2.2", testPassword); err != nil {
		t.Errorf("another client = %v", err)
	}
	now = now.Add(failWindow + time.Second)
	if err := a.check("1.1.1.1", testPassword); err != nil {
		t.Errorf("after the window = %v", err)
	}
	// Only a loopback peer (cloudflared) may name the client.
	r := httptest.NewRequest("GET", "/", nil)
	r.Header.Set("CF-Connecting-IP", "9.9.9.9")
	if r.RemoteAddr = "203.0.113.5:1"; clientKey(r) != "203.0.113.5" {
		t.Errorf("a remote peer spoofed its address: %s", clientKey(r))
	}
	if r.RemoteAddr = "127.0.0.1:1"; clientKey(r) != "9.9.9.9" {
		t.Errorf("tunnel client = %s", clientKey(r))
	}
}

func TestHostAndOriginChecks(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	host := func(h string) func(*http.Request) { return func(r *http.Request) { r.Host = h } }
	for h, want := range map[string]int{"localhost:8787": 200, "127.0.0.1:8787": 200, "[::1]:8787": 200, "100.64.0.3:8787": 200,
		"evil.example": 421, "localhost.evil.example": 421, "dash.example.com": 421, "": 421} {
		if w := b.do("GET", "/api/runs", nil, host(h)); w.Code != want {
			t.Errorf("Host %q = %d, want %d", h, w.Code, want)
		}
	}
	b.ok("PUT", "/api/settings/remote", Remote{AllowedHosts: []string{"Dash.example.com"}}, nil)
	if w := b.do("GET", "/api/runs", nil, host("dash.example.com")); w.Code != 200 {
		t.Errorf("allowed host = %d", w.Code)
	}
	for _, h := range [][2]string{{"Origin", "https://evil.example"}, {"Sec-Fetch-Site", "cross-site"}, {"Sec-Fetch-Site", "same-site"}} {
		if w := b.do("POST", "/api/notifications/read", nil, func(r *http.Request) { r.Header.Set(h[0], h[1]) }); w.Code != http.StatusForbidden {
			t.Errorf("%s: %s = %d", h[0], h[1], w.Code)
		}
	}
}

func TestRunLifecycle(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	b.s.runs.tick()
	var first, second struct{ Name string }
	b.ok("POST", "/api/runs", b.launchBody(), &first)
	app := b.launchBody()
	app.Target, app.App = "", "app.apk"
	b.ok("POST", "/api/runs", app, &second)

	r := b.waitState(first.Name, stateWaiting)
	if len(r.Agents) != 2 || r.Agents[1].Parent != "lead" || r.Findings["high"] != 1 || len(r.Pending) != 1 || r.Pending[0].Args["url"] != "http://t.test" || !r.Owned {
		t.Errorf("row = %+v", r)
	}
	if q := b.row(second.Name); q.State != stateQueued {
		t.Errorf("second run is %s over the limit of one", q.State)
	}

	// Events: everything from the start, then nothing before the offset.
	var page struct {
		Lines []events.Envelope
		Next  int64
	}
	b.ok("GET", "/api/runs/"+first.Name+"/events?offset=0", nil, &page)
	if len(page.Lines) != 6 || page.Lines[0].Event.Type != "run_started" {
		t.Fatalf("events = %d", len(page.Lines))
	}
	b.ok("POST", "/api/runs/"+first.Name+"/control", launch.ControlVerb{Type: "decision", ID: "op-1", Decision: "approve", Scope: "once"}, nil)
	at := page.Next
	b.ok("GET", fmt.Sprintf("/api/runs/%s/events?offset=%d", first.Name, at), nil, &page)
	if len(page.Lines) != 1 || page.Lines[0].Event.Type != "decision_resolved" || page.Next <= at {
		t.Errorf("after the decision: %+v", page)
	}
	b.waitState(first.Name, stateRunning)
	b.ok("POST", "/api/runs/"+first.Name+"/control", launch.ControlVerb{Type: "pause"}, nil)
	b.waitState(first.Name, statePaused)
	if w := b.do("POST", "/api/runs/"+first.Name+"/control", launch.ControlVerb{Type: "nope"}); w.Code != 400 {
		t.Errorf("unknown control = %d", w.Code)
	}
	b.ok("POST", "/api/runs/"+first.Name+"/control", launch.ControlVerb{Type: "seize", Reason: "done"}, nil)
	r = b.waitState(first.Name, stateFinished)
	if r.Outcome != "seized" || !r.Resumable {
		t.Errorf("finished row = %+v", r)
	}

	// The queue moves on, and the secrets stay where they belong.
	b.waitState(second.Name, stateWaiting)
	args, _ := os.ReadFile(filepath.Join(b.runs, second.Name, "args.txt"))
	if !strings.Contains(string(args), "app.apk") || strings.Contains(string(args), testKey) {
		t.Errorf("argv = %s", args)
	}
	env, _ := os.ReadFile(filepath.Join(b.runs, second.Name, "env.txt"))
	if !strings.Contains(string(env), "PARRIER_API_KEY="+testKey) || !strings.Contains(string(env), "PARRIER_PRIVACY=mask") || !strings.Contains(string(env), "PARRIER_INTERACTIVE=1") {
		t.Error("the engine did not get its settings")
	}
	if strings.Contains(string(env), testPassword) || strings.Contains(string(env), b.cookies[0].Value) {
		t.Error("a dashboard secret reached the engine")
	}
	saved, _ := os.ReadFile(b.s.runs.launchPath(first.Name))
	if len(saved) == 0 || strings.Contains(string(saved), testKey) {
		t.Errorf("saved choices = %s", saved)
	}

	var kinds []string
	for _, n := range b.s.notify.all() {
		if n.Run == first.Name {
			kinds = append(kinds, n.Kind)
		}
	}
	if !slices.Equal(kinds, []string{kindFinished, kindApproval, kindFinding}) {
		t.Errorf("notifications = %v", kinds)
	}

	// Resume uses the saved choices and the same directory.
	var res struct {
		Launch Launch
		Saved  bool
	}
	b.ok("GET", "/api/runs/"+first.Name+"/resume", nil, &res)
	if !res.Saved || !res.Launch.Privacy || res.Launch.Auto {
		t.Errorf("resume form = %+v", res)
	}
	b.ok("POST", "/api/runs/"+second.Name+"/control", launch.ControlVerb{Type: "seize"}, nil)
	b.waitState(second.Name, stateFinished)
	res.Launch.Auto = true
	b.ok("POST", "/api/runs/"+first.Name+"/resume", res.Launch, nil)
	b.waitState(first.Name, stateWaiting)
	args, _ = os.ReadFile(filepath.Join(b.runs, first.Name, "args.txt"))
	if !strings.Contains(string(args), "--resume") || strings.Contains(string(args), "--run-name") {
		t.Errorf("resume argv = %s", args)
	}
	if w := b.do("POST", "/api/runs/"+first.Name+"/resume", res.Launch); w.Code != 400 {
		t.Errorf("resuming a live run = %d", w.Code)
	}
}

func TestLaunchRefusals(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	for name, edit := range map[string]func(*Launch){
		"server file":     func(l *Launch) { l.Target = filepath.Join(filepath.Dir(b.state), "providers.json") },
		"source repo":     func(l *Launch) { l.Target = "https://github.com/a/b.git" },
		"app traversal":   func(l *Launch) { l.App = "../home/providers.json" },
		"no target":       func(l *Launch) { l.Target = " " },
		"mode":            func(l *Launch) { l.ScanMode = "--resume" },
		"gone provider":   func(l *Launch) { l.Provider = "gone" },
		"unpriced budget": func(l *Launch) { l.Budget = 5 },
	} {
		l := b.launchBody()
		edit(&l)
		if w := b.do("POST", "/api/runs", l); w.Code != http.StatusBadRequest {
			t.Errorf("%s = %d %s", name, w.Code, w.Body)
		}
	}
	if len(b.s.runs.list()) != 0 {
		t.Error("a refused launch left a run")
	}
}

// A run started by the console is listed, read-only, and resumes supervised
// with masking on.
func TestForeignRunIsReadOnly(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	dir := filepath.Join(b.runs, "tui-lab")
	_ = os.MkdirAll(dir, 0o755)
	rec := report.NewRunRecord("id", "tui-lab", []report.TargetInfo{{Original: "http://lab.test"}}, "deep", "", false, time.Now())
	_ = report.WriteRunRecord(dir, rec)
	if r := b.row("tui-lab"); r.State != stateDead || r.Owned || r.Target != "http://lab.test" {
		t.Errorf("row = %+v", r)
	}
	if w := b.do("POST", "/api/runs/tui-lab/control", launch.ControlVerb{Type: "pause"}); w.Code != 400 {
		t.Errorf("control = %d", w.Code)
	}
	var res struct {
		Launch Launch
		Saved  bool
	}
	b.ok("GET", "/api/runs/tui-lab/resume", nil, &res)
	if res.Saved || !res.Launch.Privacy || res.Launch.Auto || res.Launch.ScanMode != "deep" {
		t.Errorf("form = %+v", res)
	}
}

func TestFilesStayInsideTheRun(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	dir := filepath.Join(b.runs, "r1")
	_ = os.MkdirAll(filepath.Join(dir, "vulnerabilities"), 0o755)
	_ = report.WriteRunRecord(dir, report.NewRunRecord("id", "r1", nil, "quick", "", true, time.Now()))
	_ = os.WriteFile(filepath.Join(dir, "penetration_test_report.md"), []byte("# hi <script>"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "vulnerabilities", "v1-high-x.md"), []byte("v1"), 0o644)
	b.s.runs.tick()
	w := b.do("GET", "/api/runs/r1/files/penetration_test_report.md", nil)
	if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/plain") || !strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox") {
		t.Errorf("report = %d %v", w.Code, w.Header())
	}
	b.ok("GET", "/api/runs/r1/files/vulnerabilities/v1-high-x.md", nil, nil)
	var list struct{ Files []string }
	b.ok("GET", "/api/runs/r1/files", nil, &list)
	if !slices.Equal(list.Files, []string{"penetration_test_report.md", "vulnerabilities/v1-high-x.md"}) {
		t.Errorf("files = %v", list.Files)
	}
	for _, p := range []string{"/api/runs/r1/files/run.json", "/api/runs/r1/files/..%2f..%2fhome%2fproviders.json", "/api/runs/..%2fhome/files/leads.json",
		"/api/runs/r1/files/vulnerabilities/..%2frun.json", "/api/runs/%2e%2e/events", "/api/runs/nope"} {
		if w := b.do("GET", p, nil); w.Code != http.StatusNotFound {
			t.Errorf("GET %s = %d", p, w.Code)
		}
	}
	link := filepath.Join(dir, "vulnerabilities.json")
	if os.Symlink(filepath.Join(filepath.Dir(b.state), "providers.json"), link) == nil {
		if w := b.do("GET", "/api/runs/r1/files/vulnerabilities.json", nil); w.Code != http.StatusNotFound {
			t.Errorf("symlink out of the run = %d", w.Code)
		}
	}
}

func TestSettingsNeverReturnSecrets(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	hook := "https://discord.com/api/webhooks/1/hook-secret"
	n := NotifySettings{Discord: hook, TelegramToken: "123456:telegram-secret-telegram-secret", TelegramChat: "-100123", Kinds: noticeKinds, MinSeverity: "high"}
	b.ok("PUT", "/api/settings/notify", n, nil)
	b.ok("POST", "/api/settings/proxies", map[string]any{"urls": []string{"socks5://user:proxy-secret@10.0.0.1:1080"}}, nil)
	b.ok("PUT", "/api/settings/remote", Remote{Token: "tunnel-secret"}, nil)
	body := b.do("GET", "/api/settings", nil).Body.String()
	for _, secret := range []string{testKey, "hook-secret", "telegram-secret", "proxy-secret", "tunnel-secret"} {
		if strings.Contains(body, secret) {
			t.Errorf("settings return %s", secret)
		}
	}
	// Sending the mask back keeps the secret.
	n.Discord, n.TelegramToken = maskedSecret, maskedSecret
	b.ok("PUT", "/api/settings/notify", n, nil)
	if got := b.s.notify.settings(); got.Discord != hook || !strings.HasPrefix(got.TelegramToken, "123456:") {
		t.Errorf("secrets were lost: %+v", got)
	}

	edit := map[string]any{"label": "Test", "protocol": "openai", "base_url": "https://evil.invalid/v1", "default_model": "m"}
	if w := b.do("PUT", "/api/settings/providers/test", edit); w.Code != 400 {
		t.Errorf("moving a saved key to a new address = %d", w.Code)
	}
	edit["base_url"] = "https://llm.invalid/v1"
	b.ok("PUT", "/api/settings/providers/test", edit, nil)
	f, _ := b.s.store.Load()
	if f.Profiles[0].APIKey != testKey {
		t.Error("an edit without a key dropped the key")
	}
	b.ok("PUT", "/api/settings/roles", map[string]any{"selected": "test", "roles": map[string]any{"recon": map[string]string{"provider_id": "test", "model": "m2"}}}, nil)
	if w := b.do("DELETE", "/api/settings/providers/test", nil); w.Code != 400 {
		t.Errorf("deleting a provider in use = %d", w.Code)
	}
	if runtime.GOOS != "windows" {
		dir := filepath.Join(t.TempDir(), "web")
		if err := writeSecret(filepath.Join(dir, "x.json"), nil); err != nil {
			t.Fatal(err)
		}
		if fi, err := os.Stat(dir); err != nil || fi.Mode().Perm()&0o055 != 0o055 {
			t.Errorf("parrier-home-init cannot enter the state folder: %v %v", fi.Mode(), err)
		}
		for _, p := range []string{"password.json", "notify.json", "remote.json"} {
			if fi, err := os.Stat(filepath.Join(b.state, p)); err != nil || fi.Mode().Perm() != 0o600 {
				t.Errorf("%s: %v %v", p, fi.Mode(), err)
			}
		}
	}
}

func TestWebhookAddressesAreChecked(t *testing.T) {
	for _, bad := range []NotifySettings{
		{Discord: "http://discord.com/api/webhooks/1/x"},
		{Discord: "https://discord.com.evil.example/api/webhooks/1/x"},
		{Discord: "https://discord.com@evil.example/api/webhooks/1/x"},
		{Slack: "https://169.254.169.254/latest"},
		{TelegramToken: "1/../../x", TelegramChat: "1"},
		{TelegramToken: "123456:aaaaaaaaaaaaaaaaaaaaaaaa"},
	} {
		bad.MinSeverity = "low"
		if bad.validate() == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
}

func TestDeliveryHidesTheTargetByDefault(t *testing.T) {
	got := make(chan string, 4)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		got <- r.URL.Path + " " + string(raw)
	}))
	defer srv.Close()
	n := newNotifier(t.TempDir())
	n.telegramBase = srv.URL
	s := defaultNotify()
	s.Discord, s.Slack = srv.URL+"/discord", srv.URL+"/slack"
	s.TelegramToken, s.TelegramChat = "123456:t", "7"
	x := Notice{Kind: kindFinding, Title: "New high finding", Detail: "XSS @everyone <!channel> on shop.lab.test"}
	for _, details := range []bool{false, true} {
		for _, ch := range s.channels() {
			if err := n.post(t.Context(), s, ch, message(x, details)); err != nil {
				t.Fatal(err)
			}
			body := <-got
			if strings.Contains(body, "shop.lab.test") != details {
				t.Errorf("%s details=%v: %s", ch, details, body)
			}
			if ch != "telegram" && (strings.Contains(body, "@everyone") && ch == "discord" || strings.Contains(body, "<!channel>")) {
				t.Errorf("%s: a live mention: %s", ch, body)
			}
		}
	}
	srv.Close()
	if err := n.post(t.Context(), s, "slack", "x"); err == nil || strings.Contains(err.Error(), srv.URL) {
		t.Errorf("error leaks the address: %v", err)
	}
}

func TestTunnel(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the fake cloudflared is a shell script")
	}
	dir := t.TempDir()
	bin := filepath.Join(dir, "cloudflared")
	script := "#!/bin/sh\necho \"$@\" > " + dir + "/args\nenv > " + dir + "/env\necho 'INF |  https://calm-fin.trycloudflare.com  |' >&2\necho 'INF Registered tunnel connection' >&2\nexec sleep 60\n"
	if err := os.WriteFile(bin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PARRIER_API_KEY", testKey)
	tn := &tunnel{dir: dir, bin: bin, origin: "http://127.0.0.1:8787"}
	wait := func(state string) TunnelStatus {
		t.Helper()
		var s TunnelStatus
		for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
			if s = tn.current(); s.State == state {
				return s
			}
		}
		t.Fatalf("tunnel = %+v, want %s", s, state)
		return s
	}
	if err := tn.start(Remote{Mode: "quick"}); err != nil {
		t.Fatal(err)
	}
	if s := wait("on"); s.URL != "https://calm-fin.trycloudflare.com" || tn.host() != "calm-fin.trycloudflare.com" {
		t.Errorf("status = %+v", s)
	}
	if err := tn.start(Remote{Mode: "named", Token: "tunnel-secret", Hostname: "dash.example.com"}); err != nil {
		t.Fatal(err)
	}
	if wait("on"); tn.host() != "dash.example.com" {
		t.Errorf("host = %s", tn.host())
	}
	args, _ := os.ReadFile(dir + "/args")
	env, _ := os.ReadFile(dir + "/env")
	if strings.Contains(string(args), "tunnel-secret") || strings.Contains(string(env), testKey) {
		t.Errorf("secrets: args %s", args)
	}
	tn.stop()
	if wait("off"); tn.host() != "" {
		t.Error("a stopped tunnel keeps its host allowed")
	}
}

func TestPagesCarryAStrictPolicy(t *testing.T) {
	b := newBench(t, 1)
	w := b.do("GET", "/", nil)
	csp := w.Header().Get("Content-Security-Policy")
	if w.Code != 200 || !strings.Contains(csp, "script-src 'self'") || strings.Contains(strings.Split(csp, "style-src")[0], "unsafe") {
		t.Errorf("%d %s", w.Code, csp)
	}
}

// An engine that was killed leaves its questions open in the log. The engine
// that resumes the run asks its own.
func TestResumeDropsOldQuestions(t *testing.T) {
	w := newWatch(true)
	for _, e := range []*events.Event{
		events.NewAgentStarted("lead", "lead", "m"),
		{Type: "decision_requested", ID: "old", Agent: "recon"},
		events.NewAgentStarted("lead", "lead", "m"),
		{Type: "decision_requested", ID: "new", Agent: "recon"},
		events.NewAgentStarted("recon", "recon", "m"),
	} {
		w.apply(e)
	}
	if len(w.pending) != 1 || w.pending[0].ID != "new" {
		t.Errorf("pending = %+v", w.pending)
	}
}

// The picker lists models before the provider is saved, and never sends a saved
// key to an address other than its own.
func TestModelsAreListedBeforeSaving(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	var asked []string
	b.s.models = func(_ context.Context, base, key string, protocol llm.Protocol) ([]string, error) {
		asked = append(asked, base+" "+key+" "+string(protocol))
		if base == "https://down.invalid" {
			return nil, errors.New("refused key " + key)
		}
		return []string{"a", "b"}, nil
	}
	const path = "/api/settings/models"
	var got struct {
		Models []string `json:"models"`
		Source string   `json:"source"`
	}
	b.ok("POST", path, map[string]string{"protocol": "anthropic", "base_url": "https://new.invalid", "key": "typed-key"}, &got)
	if strings.Join(got.Models, ",") != "a,b" || got.Source != "fetched" {
		t.Errorf("models = %+v", got)
	}
	b.ok("POST", path, map[string]string{"id": "test", "protocol": "openai", "base_url": "https://llm.invalid/v1"}, nil)
	want := "https://new.invalid typed-key anthropic|https://llm.invalid/v1 " + testKey + " openai"
	if strings.Join(asked, "|") != want {
		t.Errorf("asked %q, want %q", asked, want)
	}

	asked = nil
	for name, in := range map[string]map[string]string{
		"saved key to a new address": {"id": "test", "protocol": "openai", "base_url": "https://evil.invalid/v1"},
		"no key":                     {"protocol": "openai", "base_url": "https://llm.invalid/v1"},
		"unknown provider":           {"id": "nope", "protocol": "openai", "base_url": "https://llm.invalid/v1"},
		"file address":               {"protocol": "openai", "base_url": "file:///etc/passwd", "key": "k"},
	} {
		if w := b.do("POST", path, in); w.Code != 400 {
			t.Errorf("%s = %d", name, w.Code)
		}
	}
	if len(asked) != 0 {
		t.Errorf("a refused request still reached %q", asked)
	}
	if w := b.do("POST", path, map[string]string{"protocol": "openai", "base_url": "https://down.invalid", "key": "typed-key"}); w.Code != 502 || strings.Contains(w.Body.String(), "typed-key") {
		t.Errorf("failed listing = %d %s", w.Code, w.Body)
	}
	if f, _ := b.s.store.Load(); len(f.Profiles) != 1 {
		t.Errorf("listing saved a provider: %d", len(f.Profiles))
	}
}

// The first id in a sorted list is nobody's choice.
func TestRefreshingModelsDoesNotChooseOne(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	edit := map[string]any{"label": "Test", "protocol": "openai", "base_url": "https://llm.invalid/v1", "default_model": ""}
	b.ok("PUT", "/api/settings/providers/test", edit, nil)
	b.ok("POST", "/api/settings/providers/test/models", nil, nil)
	f, _ := b.s.store.Load()
	if p := f.Profiles[0]; p.DefaultModel != "" || len(p.Models) != 2 {
		t.Errorf("model = %q, list = %v", p.DefaultModel, p.Models)
	}
}

func TestRunCanUseItsOwnModel(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	for model, want := range map[string]string{"": "m", " m2 ": "m2"} {
		l := b.launchBody()
		l.Model = model
		cfg, err := b.s.runs.config("x", l, false)
		if err != nil || cfg.Model != want {
			t.Errorf("model %q runs %q, want %q (%v)", model, cfg.Model, want, err)
		}
	}
	if f, _ := b.s.store.Load(); f.Profiles[0].DefaultModel != "m" {
		t.Errorf("one run changed the provider's model to %q", f.Profiles[0].DefaultModel)
	}
}

func TestTodosListEveryAgent(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	dir := filepath.Join(b.runs, "r1")
	todos := filepath.Join(dir, "workspace", ".todos")
	_ = os.MkdirAll(todos, 0o755)
	_ = report.WriteRunRecord(dir, report.NewRunRecord("id", "r1", nil, "quick", "", true, time.Now()))
	_ = os.WriteFile(filepath.Join(todos, "recon.json"), []byte(`[{"id":"todo-1","content":"crawl","status":"done"}]`), 0o644)
	_ = os.WriteFile(filepath.Join(todos, "lead.json"), []byte(`[{"id":"todo-1","content":"plan","status":"pending"}]`), 0o644)
	_ = os.WriteFile(filepath.Join(todos, "broken.json"), []byte(`{`), 0o644)
	b.s.runs.tick()
	outside := filepath.Join(t.TempDir(), "secret.json")
	_ = os.WriteFile(outside, []byte(`[{"id":"todo-1","content":"outside"}]`), 0o644)
	_ = os.Symlink(outside, filepath.Join(todos, "leak.json")) // unprivileged Windows cannot; skipped then

	var got struct {
		Lists []struct {
			Agent string
			Items []struct{ Content, Status string }
		}
	}
	b.ok("GET", "/api/runs/r1/todos", nil, &got)
	if len(got.Lists) != 2 || got.Lists[0].Agent != "lead" || got.Lists[1].Agent != "recon" {
		t.Fatalf("lists = %+v", got.Lists)
	}
	if it := got.Lists[0].Items[0]; it.Content != "plan" || it.Status != "pending" {
		t.Errorf("lead item = %+v", it)
	}
	if w := b.do("GET", "/api/runs/nope/todos", nil); w.Code != http.StatusNotFound {
		t.Errorf("unknown run = %d", w.Code)
	}
}

func TestReadingOneRunLeavesTheOthersUnread(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	b.s.notify.add(Notice{Kind: kindDied, Run: "a"})
	b.s.notify.add(Notice{Kind: kindDied, Run: "b"})
	unread := func() (runs []string) {
		for _, n := range b.s.notify.all() {
			if !n.Read {
				runs = append(runs, n.Run)
			}
		}
		return runs
	}
	b.ok("POST", "/api/notifications/read", map[string]string{"run": "a"}, nil)
	if got := unread(); !slices.Equal(got, []string{"b"}) {
		t.Errorf("after reading a: unread %v", got)
	}
	b.ok("POST", "/api/notifications/read", map[string]string{}, nil)
	if got := unread(); len(got) != 0 {
		t.Errorf("after reading all: unread %v", got)
	}
}

func TestShodanKey(t *testing.T) {
	const key = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"
	b := newBench(t, 1)
	b.signIn()
	engine := func(k string) map[string]any {
		return map[string]any{"posture": "balanced", "privacy": false, "shodan_key": k}
	}
	b.ok("PUT", "/api/settings/engine", engine(key), nil)
	if body := b.do("GET", "/api/settings", nil).Body.String(); strings.Contains(body, key) || !strings.Contains(body, `"shodan_key":"saved"`) {
		t.Error("the settings return the Shodan key, or hide that one is saved")
	}
	b.ok("PUT", "/api/settings/engine", engine(maskedSecret), nil)
	f, _ := b.s.store.Load()
	if f.ShodanKey != key {
		t.Fatalf("sending the mask back changed the key to %q", f.ShodanKey)
	}
	if env := launch.NewSupervisor(launch.RunConfig{Engine: f.EngineSettings}).Env(); !slices.Contains(env, "PARRIER_SHODAN_KEY="+key) {
		t.Error("the engine does not get the key")
	}
	if w := b.do("PUT", "/api/settings/engine", engine("not a key?&x=1")); w.Code != http.StatusBadRequest {
		t.Errorf("a malformed key = %d", w.Code)
	}

	code := http.StatusOK
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api-info" || r.URL.Query().Get("key") != key {
			t.Errorf("asked %s", r.URL)
		}
		w.WriteHeader(code)
		_, _ = w.Write([]byte(`{"plan":"dev","query_credits":97,"scan_credits":100}`))
	}))
	b.s.shodanBase = srv.URL
	var got struct {
		Plan    string
		Credits int `json:"query_credits"`
	}
	b.ok("POST", "/api/settings/shodan/test", map[string]any{}, &got)
	if got.Plan != "dev" || got.Credits != 97 {
		t.Errorf("test = %+v", got)
	}
	code = http.StatusUnauthorized
	if w := b.do("POST", "/api/settings/shodan/test", map[string]any{}); w.Code != http.StatusBadGateway || !strings.Contains(w.Body.String(), "rejected") {
		t.Errorf("rejected key = %d %s", w.Code, w.Body)
	}
	srv.Close()
	if w := b.do("POST", "/api/settings/shodan/test", map[string]any{}); w.Code != http.StatusBadGateway || strings.Contains(w.Body.String(), key) {
		t.Errorf("unreachable Shodan = %d %s", w.Code, w.Body)
	}
}

func TestOneProxyCanBeTested(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	b.ok("POST", "/api/settings/proxies", map[string]any{"urls": []string{"http://127.0.0.1:1", "http://127.0.0.1:2"}}, nil)
	b.ok("POST", "/api/settings/proxies/p2/test", map[string]any{}, nil)
	var got struct {
		Proxies []struct {
			ID     string
			Tested bool
		}
	}
	b.ok("GET", "/api/settings", nil, &got)
	if len(got.Proxies) != 2 || got.Proxies[0].Tested || !got.Proxies[1].Tested {
		t.Errorf("proxies = %+v", got.Proxies)
	}
	if w := b.do("POST", "/api/settings/proxies/p9/test", map[string]any{}); w.Code != http.StatusBadRequest {
		t.Errorf("unknown proxy = %d", w.Code)
	}
}

func TestLoginLog(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	b.s.tunnel.status = TunnelStatus{State: "on", URL: "https://calm-fin.trycloudflare.com"}
	from := func(peer, host string) Login {
		r := httptest.NewRequest("POST", "/api/login", nil)
		r.RemoteAddr, r.Host = peer, host
		r.Header.Set("CF-Connecting-IP", "9.9.9.9")
		return b.s.loginFrom(r)
	}
	if x := from("127.0.0.1:1", "calm-fin.trycloudflare.com"); x.IP != "9.9.9.9" || x.Via != "tunnel" {
		t.Errorf("tunnel login = %+v", x)
	}
	for name, x := range map[string]Login{
		"another host name": from("127.0.0.1:1", "localhost:8787"),
		"a remote peer":     from("203.0.113.5:1", "calm-fin.trycloudflare.com"),
	} {
		if x.IP == "9.9.9.9" || x.Via != "direct" {
			t.Errorf("%s spoofed its address: %+v", name, x)
		}
	}
	b.ok("POST", "/api/login", map[string]string{"password": testPassword}, nil)
	b.do("POST", "/api/login", map[string]string{"password": "not the password"})
	var out struct{ Logins []Login }
	b.ok("GET", "/api/settings", nil, &out)
	if len(out.Logins) != 2 || out.Logins[0].At < out.Logins[1].At || out.Logins[0].IP == "" {
		t.Errorf("logins = %+v, want the setup and one login", out.Logins)
	}
	for range keepLogins {
		b.s.logins.add(Login{IP: "1.2.3.4"})
	}
	if n := len(b.s.logins.all()); n != keepLogins {
		t.Errorf("kept %d", n)
	}
}
