// Package web is the dashboard behind `parrier web`: it starts, watches and
// controls runs over HTTP and serves the frontend built from web/.
//
// Design and threat model:
// docs/superpowers/specs/2026-12-26-web-dashboard-design.md.
package web

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"parrier/internal/launch"
	"parrier/internal/llm"
	"parrier/internal/proxy"
)

// assets holds placeholder.html and, in a release build, the exported frontend
// under app/. Next writes to _next/, which embed skips without "all:".
//
//go:embed all:assets
var assets embed.FS

// Options are the dashboard's paths and limits.
type Options struct {
	StateDir, ProvidersPath, ProxyPath string
	RunsDir, TargetsDir                string
	MaxRuns                            int
	AllowedHosts                       []string // from the environment, on top of the saved ones
	Origin                             string   // where cloudflared finds this server
	Version                            string
	EngineBin                          string // empty: this binary
	CloudflaredBin                     string
}

// Server is the dashboard's HTTP handler and its background work.
type Server struct {
	opts    Options
	auth    *auth
	runs    *manager
	notify  *notifier
	tunnel  *tunnel
	logins  *loginLog
	store   launch.Store
	models  func(ctx context.Context, base, key string, p llm.Protocol) ([]string, error)
	handler http.Handler
	// MCP Test button: how long a probe may take, and how its container is
	// removed when it could not do that itself. Test seams.
	probeTimeout    time.Duration
	removeContainer func(name string)
	// shodanBase is replaced by tests.
	shodanBase string

	settingsMu sync.Mutex // one read-modify-write of a settings file at a time
	proxyMu    sync.Mutex // separate: a proxy test can take a minute
	static     fs.FS
	csp        map[string]string // html file -> its Content-Security-Policy
}

// New prepares a dashboard. Nothing runs until Run.
func New(o Options) (*Server, error) {
	s := &Server{opts: o, auth: newAuth(o.StateDir), notify: newNotifier(o.StateDir), store: launch.Store{Path: o.ProvidersPath}, models: llm.ListModels,
		probeTimeout: mcpProbeTimeout, removeContainer: removeDockerContainer, shodanBase: "https://api.shodan.io"}
	s.logins = &loginLog{dir: o.StateDir}
	s.tunnel = &tunnel{dir: o.StateDir, bin: o.CloudflaredBin, origin: o.Origin}
	s.runs = &manager{runsDir: o.RunsDir, targetsDir: o.TargetsDir, stateDir: o.StateDir, proxyPath: o.ProxyPath, engineBin: o.EngineBin,
		max: max(o.MaxRuns, 1), store: s.store, note: s.notify.event,
		children: map[string]*child{}, watches: map[string]*watch{}, known: map[string]bool{}, disk: map[string]cachedRow{}}
	if err := s.loadStatic(assets); err != nil {
		return nil, err
	}
	s.handler = s.routes()
	return s, nil
}

// Run watches runs, delivers notifications and keeps the saved tunnel open
// until ctx ends.
func (s *Server) Run(ctx context.Context) {
	defer s.tunnel.stop()
	go s.notify.deliver(ctx)
	if r := s.tunnel.settings(); r.Mode != "" {
		if _, ok, _ := s.auth.load(); ok {
			_ = s.tunnel.start(r) // a failure shows on the settings page
		}
	}
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		s.runs.tick()
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (s *Server) routes() http.Handler {
	open, private := http.NewServeMux(), http.NewServeMux()

	open.HandleFunc("GET /api/session", s.getSession)
	open.HandleFunc("POST /api/setup", s.postSetup)
	open.HandleFunc("POST /api/login", s.postLogin)
	open.Handle("/api/", s.requireSession(private))
	open.HandleFunc("/", s.serveStatic)

	private.HandleFunc("POST /api/logout", s.postLogout)
	private.HandleFunc("POST /api/password", s.postPassword)

	private.HandleFunc("GET /api/runs", s.getRuns)
	private.HandleFunc("POST /api/runs", s.postRun)
	private.HandleFunc("GET /api/runs/{name}", s.getRun)
	private.HandleFunc("GET /api/runs/{name}/events", s.getEvents)
	private.HandleFunc("POST /api/runs/{name}/control", s.postControl)
	private.HandleFunc("GET /api/runs/{name}/resume", s.getResume)
	private.HandleFunc("POST /api/runs/{name}/resume", s.postResume)
	private.HandleFunc("DELETE /api/runs/{name}/queue", s.deleteQueue)
	private.HandleFunc("GET /api/runs/{name}/todos", s.getTodos)
	private.HandleFunc("GET /api/runs/{name}/files", s.getFiles)
	private.HandleFunc("GET /api/runs/{name}/files/{file...}", s.getFile)

	private.HandleFunc("GET /api/settings", s.getSettings)
	private.HandleFunc("PUT /api/settings/engine", s.putEngine)
	private.HandleFunc("PUT /api/settings/roles", s.putRoles)
	private.HandleFunc("POST /api/settings/providers", s.postProvider)
	private.HandleFunc("PUT /api/settings/providers/{id}", s.putProvider)
	private.HandleFunc("DELETE /api/settings/providers/{id}", s.deleteProvider)
	private.HandleFunc("POST /api/settings/providers/{id}/models", s.postModels)
	private.HandleFunc("POST /api/settings/models", s.postListModels)
	private.HandleFunc("POST /api/settings/mcp", s.postMCP)
	private.HandleFunc("PUT /api/settings/mcp/{name}", s.putMCP)
	private.HandleFunc("DELETE /api/settings/mcp/{name}", s.deleteMCP)
	private.HandleFunc("PUT /api/settings/mcp/{name}/enabled", s.putMCPEnabled)
	private.HandleFunc("POST /api/settings/mcp/{name}/test", s.postMCPTest)
	private.HandleFunc("POST /api/settings/proxies", s.postProxies)
	private.HandleFunc("DELETE /api/settings/proxies/{id}", s.deleteProxy)
	private.HandleFunc("PUT /api/settings/proxies/mode", s.putProxyMode)
	private.HandleFunc("POST /api/settings/proxies/test", s.postProxyTest)
	private.HandleFunc("POST /api/settings/proxies/{id}/test", s.postOneProxyTest)
	private.HandleFunc("POST /api/settings/shodan/test", s.postShodanTest)
	private.HandleFunc("PUT /api/settings/notify", s.putNotify)
	private.HandleFunc("POST /api/settings/notify/test", s.postNotifyTest)
	private.HandleFunc("PUT /api/settings/remote", s.putRemote)

	private.HandleFunc("GET /api/notifications", s.getNotifications)
	private.HandleFunc("POST /api/notifications/read", s.postRead)

	// Same-origin only: checks Sec-Fetch-Site and Origin on unsafe methods.
	return s.guard(http.NewCrossOriginProtection().Handler(open))
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) { s.handler.ServeHTTP(w, r) }

func (s *Server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
		h.Set("Cache-Control", "no-store")
		allowed := slices.Concat(s.opts.AllowedHosts, s.tunnel.settings().AllowedHosts, []string{s.tunnel.host()})
		if !hostAllowed(r.Host, allowed) {
			fail(w, http.StatusMisdirectedRequest, errors.New("this host name is not allowed; add it to the allowed hosts in settings, or set PARRIER_WEB_ALLOWED_HOSTS"))
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.auth.valid(r) {
			fail(w, http.StatusUnauthorized, errors.New("log in first"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func reply(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
}

// done answers a change: the error, or an empty object.
func done(w http.ResponseWriter, err error) {
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	reply(w, struct{}{})
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		fail(w, http.StatusBadRequest, errors.New("the request is not valid JSON for this action"))
		return false
	}
	return true
}

// ---- session ----

func (s *Server) getSession(w http.ResponseWriter, r *http.Request) {
	_, exists, err := s.auth.load()
	if err != nil {
		fail(w, http.StatusInternalServerError, errors.New("the password file cannot be read"))
		return
	}
	out := map[string]any{"setup": !exists, "authed": s.auth.valid(r)}
	if out["authed"] == true {
		out["version"] = s.opts.Version
	}
	reply(w, out)
}

// login answers a password attempt and reports whether it opened a session.
func (s *Server) login(w http.ResponseWriter, r *http.Request, err error) bool {
	if err == nil {
		var c *http.Cookie
		if c, err = s.auth.open(isHTTPS(r)); err == nil {
			http.SetCookie(w, c)
			if known, err := s.auth.remember(isHTTPS(r)); err == nil {
				http.SetCookie(w, known)
			}
			reply(w, struct{}{})
			return true
		}
	}
	code := http.StatusBadRequest
	switch {
	case errors.Is(err, errTooMany):
		code = http.StatusTooManyRequests
	case errors.Is(err, errBadPassword):
		code = http.StatusUnauthorized
	case errors.Is(err, errNotLocal), errors.Is(err, errBadCode):
		code = http.StatusForbidden
	}
	fail(w, code, err)
	return false
}

func (s *Server) postSetup(w http.ResponseWriter, r *http.Request) {
	var in struct{ Password, Code string }
	if !decode(w, r, &in) {
		return
	}
	err := errNotLocal
	if openedLocally(r) {
		err = s.auth.setup(in.Password, in.Code)
	}
	if s.login(w, r, err) {
		s.logins.add(s.loginFrom(r))
	}
}

func (s *Server) postLogin(w http.ResponseWriter, r *http.Request) {
	var in struct{ Password string }
	if decode(w, r, &in) {
		if s.login(w, r, s.auth.check(s.auth.client(r), in.Password)) {
			s.logins.add(s.loginFrom(r))
		}
	}
}

func (s *Server) postLogout(w http.ResponseWriter, r *http.Request) {
	s.auth.close(r)
	http.SetCookie(w, &http.Cookie{Name: cookieName, Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteStrictMode})
	reply(w, struct{}{})
}

func (s *Server) postPassword(w http.ResponseWriter, r *http.Request) {
	var in struct{ Current, Next string }
	if !decode(w, r, &in) {
		return
	}
	err := s.auth.check(s.auth.client(r), in.Current)
	if err == nil {
		err = s.auth.setPassword(in.Next)
	}
	s.login(w, r, err) // every other session is closed; this one reopens
}

// isHTTPS decides the cookie's Secure flag. A proxy header can only make the
// cookie stricter.
func isHTTPS(r *http.Request) bool {
	return r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"
}

// ---- runs ----

func (s *Server) getRuns(w http.ResponseWriter, r *http.Request) {
	reply(w, map[string]any{"runs": s.runs.list(), "max": s.runs.max})
}

func (s *Server) postRun(w http.ResponseWriter, r *http.Request) {
	var in Launch
	if !decode(w, r, &in) {
		return
	}
	name, err := s.runs.submit(in)
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	reply(w, map[string]string{"name": name})
}

// runName reads the route's run name, answering 404 for anything that is not a
// known run.
func (s *Server) runName(w http.ResponseWriter, r *http.Request) (string, Row, bool) {
	name := r.PathValue("name")
	if validName(name) {
		if row, ok := s.runs.get(name); ok {
			return name, row, true
		}
	}
	fail(w, http.StatusNotFound, errors.New("no such run"))
	return "", Row{}, false
}

func (s *Server) getRun(w http.ResponseWriter, r *http.Request) {
	if _, row, ok := s.runName(w, r); ok {
		reply(w, row)
	}
}

const (
	eventsChunk = 1 << 20
	eventsWait  = 20 * time.Second
)

// getEvents returns whole event lines after a byte offset, waiting for new
// ones. Long polling passes every proxy; Cloudflare quick tunnels buffer SSE.
func (s *Server) getEvents(w http.ResponseWriter, r *http.Request) {
	name, _, ok := s.runName(w, r)
	if !ok {
		return
	}
	offset, err := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	if err != nil || offset < 0 {
		offset = 0
	}
	path := filepath.Join(s.runs.dir(name), launch.EventsFileName)
	give := time.Now().Add(eventsWait)
	for {
		lines, next, reset := readEvents(path, offset)
		if len(lines) > 0 || reset || time.Now().After(give) {
			reply(w, map[string]any{"lines": lines, "next": next, "reset": reset})
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-time.After(200 * time.Millisecond):
		}
	}
}

// readEvents reads up to about one chunk of complete lines. reset means the log
// is shorter than the offset: the client must start over.
func readEvents(path string, offset int64) (lines []json.RawMessage, next int64, reset bool) {
	lines = []json.RawMessage{}
	f, err := os.Open(path)
	if err != nil {
		return lines, offset, false
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return lines, offset, false
	}
	if fi.Size() < offset {
		return lines, 0, true
	}
	for limit := int64(eventsChunk); ; limit *= 4 { // grow only for a single huge line
		buf := make([]byte, min(limit, fi.Size()-offset))
		n, _ := f.ReadAt(buf, offset)
		buf = buf[:n]
		end := strings.LastIndexByte(string(buf), '\n')
		if end < 0 {
			if offset+limit < fi.Size() {
				continue
			}
			return lines, offset, false
		}
		for line := range strings.Lines(string(buf[:end+1])) {
			if line = strings.TrimSpace(line); json.Valid([]byte(line)) {
				lines = append(lines, json.RawMessage(line))
			}
		}
		return lines, offset + int64(end) + 1, false
	}
}

func (s *Server) postControl(w http.ResponseWriter, r *http.Request) {
	name, _, ok := s.runName(w, r)
	var in launch.ControlVerb
	if ok && decode(w, r, &in) {
		done(w, s.runs.control(name, in))
	}
}

func (s *Server) getResume(w http.ResponseWriter, r *http.Request) {
	name, _, ok := s.runName(w, r)
	if !ok {
		return
	}
	l, found, err := s.runs.saved(name)
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	reply(w, map[string]any{"launch": l, "saved": found})
}

func (s *Server) postResume(w http.ResponseWriter, r *http.Request) {
	name, _, ok := s.runName(w, r)
	var in Launch
	if ok && decode(w, r, &in) {
		done(w, s.runs.resume(name, in))
	}
}

func (s *Server) deleteQueue(w http.ResponseWriter, r *http.Request) {
	name, _, ok := s.runName(w, r)
	if !ok {
		return
	}
	if !s.runs.unqueue(name) {
		fail(w, http.StatusConflict, errors.New("this run is no longer in the queue"))
		return
	}
	reply(w, struct{}{})
}

var (
	runFiles    = []string{"penetration_test_report.md", "vulnerabilities.json", "vulnerabilities.csv", "leads.json", "coverage.json"}
	findingFile = regexp.MustCompile(`^vulnerabilities/[A-Za-z0-9][A-Za-z0-9._-]*\.md$`)
)

type todoList struct {
	Agent string            `json:"agent"`
	Items []json.RawMessage `json:"items"`
}

const (
	maxTodoFile  = 1 << 20
	maxTodoFiles = 100
)

// openUntrusted opens a path that the run's sandbox can replace. Without
// O_NONBLOCK, opening a named pipe waits for a writer.
func openUntrusted(root *os.Root, name string) (*os.File, fs.FileMode, error) {
	f, err := root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, 0, err
	}
	fi, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, 0, err
	}
	return f, fi.Mode(), nil
}

// todoFiles names the entries of the to-do folder, sorted.
func todoFiles(root *os.Root) []string {
	d, mode, err := openUntrusted(root, "workspace/.todos")
	if err != nil {
		return nil
	}
	defer d.Close()
	if !mode.IsDir() {
		return nil
	}
	names, _ := d.Readdirnames(maxTodoFiles)
	slices.Sort(names)
	return names
}

// readTodoFile reads one regular file of a sensible size.
func readTodoFile(root *os.Root, name string) ([]byte, error) {
	f, mode, err := openUntrusted(root, "workspace/.todos/"+name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if !mode.IsRegular() {
		return nil, errors.New("not a regular file")
	}
	raw, err := io.ReadAll(io.LimitReader(f, maxTodoFile+1))
	if err == nil && len(raw) > maxTodoFile {
		err = errors.New("too large")
	}
	return raw, err
}

// getTodos returns each agent's to-do list, the lead's first. A list that is
// being rewritten, corrupt or oversized is left out until the next read.
func (s *Server) getTodos(w http.ResponseWriter, r *http.Request) {
	name, _, ok := s.runName(w, r)
	if !ok {
		return
	}
	lists := []todoList{}
	// os.Root refuses a symlink that leaves the run directory.
	root, err := os.OpenRoot(s.runs.dir(name))
	if err != nil {
		fail(w, http.StatusNotFound, errors.New("no such run"))
		return
	}
	defer root.Close()
	for _, file := range todoFiles(root) {
		agent, ok := strings.CutSuffix(file, ".json")
		if !ok {
			continue
		}
		raw, err := readTodoFile(root, file)
		if err != nil {
			continue
		}
		list := todoList{Agent: agent}
		if json.Unmarshal(raw, &list.Items) != nil || len(list.Items) == 0 {
			continue
		}
		lists = append(lists, list)
	}
	slices.SortStableFunc(lists, func(a, b todoList) int {
		switch {
		case a.Agent == "lead":
			return -1
		case b.Agent == "lead":
			return 1
		}
		return 0
	})
	reply(w, map[string]any{"lists": lists})
}

// getFiles names the files of the run that getFile serves.
func (s *Server) getFiles(w http.ResponseWriter, r *http.Request) {
	name, _, ok := s.runName(w, r)
	if !ok {
		return
	}
	files := []string{}
	for _, f := range runFiles {
		if fi, err := os.Lstat(filepath.Join(s.runs.dir(name), f)); err == nil && fi.Mode().IsRegular() {
			files = append(files, f)
		}
	}
	entries, _ := os.ReadDir(filepath.Join(s.runs.dir(name), "vulnerabilities"))
	for _, e := range entries {
		if f := "vulnerabilities/" + e.Name(); e.Type().IsRegular() && findingFile.MatchString(f) {
			files = append(files, f)
		}
	}
	reply(w, map[string]any{"files": files})
}

func (s *Server) getFile(w http.ResponseWriter, r *http.Request) {
	name, _, ok := s.runName(w, r)
	if !ok {
		return
	}
	file := r.PathValue("file")
	if !slices.Contains(runFiles, file) && !findingFile.MatchString(file) {
		fail(w, http.StatusNotFound, errors.New("no such file"))
		return
	}
	// os.Root refuses a symlink that leaves the run directory.
	root, err := os.OpenRoot(s.runs.dir(name))
	if err != nil {
		fail(w, http.StatusNotFound, errors.New("no such file"))
		return
	}
	defer root.Close()
	f, err := root.Open(filepath.FromSlash(file))
	if err != nil {
		fail(w, http.StatusNotFound, errors.New("no such file"))
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	if r.URL.Query().Has("download") {
		w.Header().Set("Content-Disposition", `attachment; filename="`+name+"-"+filepath.Base(file)+`"`)
	}
	_, _ = io.Copy(w, f)
}

// ---- settings ----

type providerView struct {
	ID           string         `json:"id"`
	Label        string         `json:"label"`
	Protocol     string         `json:"protocol"`
	BaseURL      string         `json:"base_url"`
	Key          string         `json:"key"` // masked
	Models       []string       `json:"models"`
	ModelSource  string         `json:"model_source"`
	DefaultModel string         `json:"default_model"`
	Prices       *launch.Prices `json:"prices"`
}

type proxyView struct {
	proxy.Entry
	URL string `json:"url"` // masked, shadows Entry.URL
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	f, err := s.store.Load()
	if err != nil {
		fail(w, http.StatusInternalServerError, err)
		return
	}
	providers := []providerView{}
	for _, p := range f.Profiles {
		models := p.Models
		if models == nil {
			models = []string{}
		}
		providers = append(providers, providerView{p.ID, p.Label, p.Protocol, p.BaseURL, launch.MaskKey(p.APIKey), models, p.ModelSource, p.DefaultModel, p.Prices})
	}
	type template struct {
		Name      string `json:"name"`
		Protocol  string `json:"protocol"`
		BaseURL   string `json:"base_url"`
		Anthropic string `json:"anthropic_url,omitempty"` // same gateway, other protocol
	}
	templates := []template{}
	for _, t := range launch.Templates {
		v := template{Name: t.Name, Protocol: string(t.Protocol), BaseURL: t.BaseURL}
		if t.Protocol == llm.ProtocolOpenAI {
			v.Anthropic = launch.AnthropicBaseFor(t.BaseURL)
		}
		templates = append(templates, v)
	}
	type role struct {
		ID       string `json:"id"`
		Function string `json:"function"`
	}
	roles := []role{}
	for _, c := range launch.RoleContracts {
		roles = append(roles, role{c.ID, c.Function})
	}
	pool, poolErr := proxy.Load(s.opts.ProxyPath)
	proxies := []proxyView{}
	for _, e := range pool.Entries() {
		proxies = append(proxies, proxyView{e, proxy.Mask(e.URL)})
	}
	proxyError := ""
	if poolErr != nil {
		proxyError = "the proxy file cannot be read"
	}
	n := s.notify.settings()
	n.Discord, n.Slack, n.TelegramToken = maskSecret(n.Discord), maskSecret(n.Slack), maskSecret(n.TelegramToken)
	s.notify.mu.Lock()
	failures := map[string]string{}
	for k, v := range s.notify.fails {
		failures[k] = v
	}
	s.notify.mu.Unlock()
	remote := s.tunnel.settings()
	remote.Token = maskSecret(remote.Token)
	posture := f.Posture
	if posture == "" {
		posture = "balanced"
	}
	roleModels := f.RoleModels
	if roleModels == nil {
		roleModels = map[string]launch.RoleAssignment{}
	}
	f.ShodanKey = maskSecret(f.ShodanKey)
	reply(w, map[string]any{
		"selected": f.Selected, "providers": providers, "templates": templates,
		"env_model": os.Getenv("PARRIER_MODEL"),
		"roles":     roles, "role_models": roleModels,
		"engine":  engineView{f.EngineSettings, posture, f.Privacy},
		"proxies": proxies, "proxy_mode": pool.Mode(), "proxy_error": proxyError,
		"notify": n, "notify_errors": failures,
		"remote": remote, "tunnel": s.tunnel.current(), "logins": s.logins.all(),
		"apps": s.runs.apps(), "mcp_servers": mcpViews(f.MCPServers), "shodan_env": strings.TrimSpace(os.Getenv("PARRIER_SHODAN_KEY")) != "",
	})
}

const maskedSecret = "saved"

// maskSecret shows only that a secret exists. A client sends the same word back
// to keep it.
func maskSecret(v string) string {
	if v == "" {
		return ""
	}
	return maskedSecret
}

func keepSecret(in *string, old string) {
	if *in == maskedSecret {
		*in = old
	}
	*in = strings.TrimSpace(*in)
}

// updateStore is the only writer of the provider file here.
func (s *Server) updateStore(change func(*launch.StoreFile) error) error {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	f, err := s.store.Load()
	if err != nil {
		return err
	}
	if err := change(&f); err != nil {
		return err
	}
	return s.store.Save(f)
}

type engineView struct {
	launch.EngineSettings
	Posture string `json:"posture"`
	Privacy bool   `json:"privacy"`
}

var shodanKey = regexp.MustCompile(`^[A-Za-z0-9]{0,128}$`)

func (s *Server) putEngine(w http.ResponseWriter, r *http.Request) {
	var in engineView
	if !decode(w, r, &in) {
		return
	}
	var errs [2]error
	in.TargetAllow, errs[0] = launch.NormalizeScopeList(in.TargetAllow)
	in.TargetBans, errs[1] = launch.NormalizeScopeList(in.TargetBans)
	err := errors.Join(errs[:]...)
	switch {
	case err != nil:
	case !slices.Contains([]string{"", "none", "low", "medium", "high", "max"}, in.ReasoningEffort):
		err = errors.New("unknown reasoning effort")
	case !slices.Contains([]string{"quiet", "balanced", "loud"}, in.Posture):
		err = errors.New("posture must be quiet, balanced or loud")
	case in.MaxTurns < 0 || in.MaxAgents < 0:
		err = errors.New("limits cannot be negative")
	default:
		err = s.updateStore(func(f *launch.StoreFile) error {
			keepSecret(&in.ShodanKey, f.ShodanKey)
			if !shodanKey.MatchString(in.ShodanKey) {
				return errors.New("a Shodan key has only letters and digits")
			}
			f.EngineSettings, f.Posture, f.Privacy = in.EngineSettings, in.Posture, in.Privacy
			return nil
		})
	}
	done(w, err)
}

func (s *Server) putRoles(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Selected string                           `json:"selected"`
		Roles    map[string]launch.RoleAssignment `json:"roles"`
	}
	if !decode(w, r, &in) {
		return
	}
	done(w, s.updateStore(func(f *launch.StoreFile) error {
		if _, ok := launch.ProfileByID(f.Profiles, in.Selected); !ok && in.Selected != "" {
			return errors.New("unknown provider")
		}
		for role := range in.Roles {
			if role == "lead" || !slices.ContainsFunc(launch.RoleContracts, func(c launch.RoleContract) bool { return c.ID == role }) {
				return errors.New("unknown role " + role)
			}
		}
		if _, _, err := launch.ResolveRoleModels(in.Roles, f.Profiles); err != nil {
			return err
		}
		f.Selected, f.RoleModels = in.Selected, in.Roles
		return nil
	}))
}

type providerInput struct {
	Label        string         `json:"label"`
	Protocol     string         `json:"protocol"`
	BaseURL      string         `json:"base_url"`
	Key          string         `json:"key"`
	DefaultModel string         `json:"default_model"`
	Prices       *launch.Prices `json:"prices"`
}

func (in *providerInput) validate() error {
	in.Label, in.Key = strings.TrimSpace(in.Label), strings.TrimSpace(in.Key)
	in.DefaultModel = strings.TrimSpace(in.DefaultModel)
	if in.Label == "" || len(in.Label) > 80 {
		return errors.New("give the provider a name of up to 80 characters")
	}
	if err := in.validateAddress(); err != nil {
		return err
	}
	if p := in.Prices; p != nil {
		if p.InputMtok < 0 || p.CachedInputMtok < 0 || p.OutputMtok < 0 {
			return errors.New("prices cannot be negative")
		}
		if p.Empty() {
			in.Prices = nil
		}
	}
	return nil
}

func (in *providerInput) validateAddress() error {
	in.BaseURL = strings.TrimSpace(in.BaseURL)
	u, err := url.Parse(in.BaseURL)
	switch {
	case in.Protocol != string(llm.ProtocolOpenAI) && in.Protocol != string(llm.ProtocolAnthropic):
		return errors.New("protocol must be openai or anthropic")
	case err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil:
		return errors.New("the base URL must start with https:// or http://")
	}
	return nil
}

var errMovedKey = errors.New("changing the address needs the API key again, so a saved key is never sent to a new place")

func (s *Server) postProvider(w http.ResponseWriter, r *http.Request) {
	var in providerInput
	if !decode(w, r, &in) {
		return
	}
	err := in.validate()
	if err == nil && in.Key == "" {
		err = errors.New("the API key is required")
	}
	id := ""
	if err == nil {
		err = s.updateStore(func(f *launch.StoreFile) error {
			base := launch.Slug(in.Label)
			if base == "" {
				base = "provider"
			}
			id = base
			for n := 2; ; n++ {
				if _, taken := launch.ProfileByID(f.Profiles, id); !taken {
					break
				}
				id = base + "-" + strconv.Itoa(n)
			}
			f.Profiles = append(f.Profiles, launch.Profile{ID: id, Label: in.Label, Protocol: in.Protocol, BaseURL: in.BaseURL, APIKey: in.Key, DefaultModel: in.DefaultModel, Prices: in.Prices})
			if f.Selected == "" {
				f.Selected = id
			}
			return nil
		})
	}
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	reply(w, map[string]string{"id": id})
}

func (s *Server) putProvider(w http.ResponseWriter, r *http.Request) {
	var in providerInput
	if !decode(w, r, &in) {
		return
	}
	err := in.validate()
	if err == nil {
		err = s.updateStore(func(f *launch.StoreFile) error {
			i := slices.IndexFunc(f.Profiles, func(p launch.Profile) bool { return p.ID == r.PathValue("id") })
			if i < 0 {
				return errors.New("unknown provider")
			}
			p := &f.Profiles[i]
			if in.Key == "" && in.BaseURL != p.BaseURL {
				return errMovedKey
			}
			if in.Key != "" {
				p.APIKey = in.Key
			}
			p.Label, p.Protocol, p.BaseURL, p.DefaultModel, p.Prices = in.Label, in.Protocol, in.BaseURL, in.DefaultModel, in.Prices
			return nil
		})
	}
	done(w, err)
}

func (s *Server) deleteProvider(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	done(w, s.updateStore(func(f *launch.StoreFile) error {
		for role, a := range f.RoleModels {
			if a.ProviderID == id {
				return errors.New("the " + role + " role uses this provider; change the role first")
			}
		}
		f.Profiles = slices.DeleteFunc(f.Profiles, func(p launch.Profile) bool { return p.ID == id })
		if f.Selected == id {
			f.Selected = ""
			if len(f.Profiles) > 0 {
				f.Selected = f.Profiles[0].ID
			}
		}
		return nil
	}))
}

// listModels asks a provider for its models, falling back to the preset's own
// list when it has none.
func (s *Server) listModels(ctx context.Context, baseURL, key, protocol string) (models []string, source string, err error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	models, err = s.models(ctx, baseURL, key, llm.Protocol(protocol))
	if err == nil {
		return models, "fetched", nil
	}
	for _, t := range launch.Templates {
		if t.BaseURL == baseURL && len(t.Curated) > 0 {
			return t.Curated, "curated", nil
		}
	}
	return nil, "", errors.New("the provider did not return its models: " + strings.ReplaceAll(err.Error(), key, "***"))
}

// postListModels lists the models of a provider that is still being typed in.
// Without a key it uses the saved one, and only at the address it was saved for.
func (s *Server) postListModels(w http.ResponseWriter, r *http.Request) {
	var in struct {
		providerInput
		ID string `json:"id"`
	}
	if !decode(w, r, &in) {
		return
	}
	in.Key = strings.TrimSpace(in.Key)
	err := in.validateAddress()
	if err == nil && in.Key == "" {
		var f launch.StoreFile
		if f, err = s.store.Load(); err == nil {
			p, ok := launch.ProfileByID(f.Profiles, in.ID)
			switch {
			case !ok || p.APIKey == "":
				err = errors.New("the API key is required")
			case p.BaseURL != in.BaseURL:
				err = errMovedKey
			}
			in.Key = p.APIKey
		}
	}
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	models, source, err := s.listModels(r.Context(), in.BaseURL, in.Key, in.Protocol)
	if err != nil {
		fail(w, http.StatusBadGateway, err)
		return
	}
	reply(w, map[string]any{"models": models, "source": source})
}

// postModels refreshes the saved model list of a provider.
func (s *Server) postModels(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	f, err := s.store.Load()
	if err != nil {
		fail(w, http.StatusInternalServerError, err)
		return
	}
	p, ok := launch.ProfileByID(f.Profiles, id)
	if !ok {
		fail(w, http.StatusNotFound, errors.New("unknown provider"))
		return
	}
	models, source, err := s.listModels(r.Context(), p.BaseURL, p.APIKey, p.Protocol)
	if err != nil {
		fail(w, http.StatusBadGateway, err)
		return
	}
	err = s.updateStore(func(f *launch.StoreFile) error {
		for i := range f.Profiles {
			if q := &f.Profiles[i]; q.ID == id {
				q.Models, q.ModelSource = models, source
			}
		}
		return nil
	})
	if err != nil {
		fail(w, http.StatusInternalServerError, err)
		return
	}
	reply(w, map[string]any{"models": models, "source": source})
}

func (s *Server) withPool(w http.ResponseWriter, change func(*proxy.Pool) error) {
	s.proxyMu.Lock()
	defer s.proxyMu.Unlock()
	pool, err := proxy.Load(s.opts.ProxyPath)
	if err != nil {
		err = errors.New("the proxy file cannot be read")
	} else {
		err = change(pool)
	}
	done(w, err)
}

func (s *Server) postProxies(w http.ResponseWriter, r *http.Request) {
	var in struct {
		URLs []string `json:"urls"`
	}
	if !decode(w, r, &in) {
		return
	}
	s.withPool(w, func(p *proxy.Pool) error {
		added, invalid, err := p.Add(in.URLs)
		if err == nil && len(invalid) > 0 {
			err = errors.New(strconv.Itoa(added) + " added; not valid: " + strings.Join(invalid, ", "))
		}
		return err
	})
}

func (s *Server) deleteProxy(w http.ResponseWriter, r *http.Request) {
	s.withPool(w, func(p *proxy.Pool) error { return p.Delete(r.PathValue("id")) })
}

func (s *Server) putProxyMode(w http.ResponseWriter, r *http.Request) {
	var in struct{ Mode string }
	if decode(w, r, &in) {
		s.withPool(w, func(p *proxy.Pool) error { return p.SetMode(in.Mode) })
	}
}

func (s *Server) postProxyTest(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	s.withPool(w, func(p *proxy.Pool) error {
		if p.TestAll(ctx, proxy.DefaultTestURL) != nil {
			return errors.New("the test did not finish")
		}
		return nil
	})
}

func (s *Server) postOneProxyTest(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	s.withPool(w, func(p *proxy.Pool) error { return p.Test(ctx, r.PathValue("id"), proxy.DefaultTestURL) })
}

// postShodanTest asks Shodan about the saved key. It costs no credits. The key
// travels in the address, so transport errors are never shown.
func (s *Server) postShodanTest(w http.ResponseWriter, r *http.Request) {
	f, err := s.store.Load()
	key := f.ShodanKey
	if key == "" {
		key = strings.TrimSpace(os.Getenv("PARRIER_SHODAN_KEY"))
	}
	if err != nil || key == "" {
		fail(w, http.StatusBadRequest, errors.New("save a Shodan key first"))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	var info struct {
		Plan         string `json:"plan"`
		QueryCredits int    `json:"query_credits"`
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.shodanBase+"/api-info?key="+url.QueryEscape(key), nil)
	if err == nil {
		var res *http.Response
		if res, err = http.DefaultClient.Do(req); err == nil {
			defer res.Body.Close()
			switch {
			case res.StatusCode == http.StatusUnauthorized:
				fail(w, http.StatusBadGateway, errors.New("Shodan rejected the key"))
				return
			case res.StatusCode != http.StatusOK:
				fail(w, http.StatusBadGateway, fmt.Errorf("Shodan answered %d", res.StatusCode))
				return
			}
			err = json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&info)
		}
	}
	if err != nil {
		fail(w, http.StatusBadGateway, errors.New("Shodan could not be reached"))
		return
	}
	reply(w, info)
}

func (s *Server) putNotify(w http.ResponseWriter, r *http.Request) {
	var in NotifySettings
	if !decode(w, r, &in) {
		return
	}
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	old := s.notify.settings()
	keepSecret(&in.Discord, old.Discord)
	keepSecret(&in.Slack, old.Slack)
	keepSecret(&in.TelegramToken, old.TelegramToken)
	if in.Kinds == nil {
		in.Kinds = []string{}
	}
	err := in.validate()
	if err == nil {
		err = writeJSON(s.notify.settingsPath(), in)
	}
	done(w, err)
}

func (s *Server) postNotifyTest(w http.ResponseWriter, r *http.Request) {
	var in struct{ Channel string }
	if decode(w, r, &in) {
		done(w, s.notify.post(r.Context(), s.notify.settings(), in.Channel, "Parrier: test notification"))
	}
}

func (s *Server) putRemote(w http.ResponseWriter, r *http.Request) {
	var in Remote
	if !decode(w, r, &in) {
		return
	}
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	old := s.tunnel.settings()
	keepSecret(&in.Token, old.Token)
	err := in.normalize()
	if err == nil {
		err = writeJSON(s.tunnel.path(), in)
	}
	if err == nil {
		same := in.Mode == old.Mode && in.Token == old.Token && in.Hostname == old.Hostname
		switch state := s.tunnel.current().State; {
		case in.Mode == "":
			s.tunnel.stop()
		case !same || state == "off" || state == "failed":
			err = s.tunnel.start(in)
		}
	}
	done(w, err)
}

func (s *Server) getNotifications(w http.ResponseWriter, r *http.Request) {
	reply(w, map[string]any{"items": s.notify.all()})
}

func (s *Server) postRead(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Run string `json:"run"`
	}
	if decode(w, r, &in) {
		s.notify.markRead(in.Run)
		reply(w, struct{}{})
	}
}

// ---- frontend ----

var inlineScript = regexp.MustCompile(`(?s)<script([^>]*)>(.*?)</script>`)

// loadStatic picks the built frontend (or the placeholder) and computes each
// page's policy. Next's bootstrap scripts are inline; they are allowed by hash.
func (s *Server) loadStatic(all fs.FS) error {
	root, err := fs.Sub(all, "assets/app")
	if err != nil {
		return err
	}
	if _, err := fs.Stat(root, "index.html"); err != nil {
		if root, err = fs.Sub(all, "assets/placeholder"); err != nil {
			return err
		}
	}
	s.static, s.csp = root, map[string]string{}
	return fs.WalkDir(root, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(p, ".html") {
			return err
		}
		page, err := fs.ReadFile(root, p)
		if err != nil {
			return err
		}
		scripts, seen := "'self'", map[string]bool{}
		for _, m := range inlineScript.FindAllSubmatch(page, -1) {
			if strings.Contains(string(m[1]), " src=") {
				continue
			}
			sum := sha256.Sum256(m[2])
			if h := " 'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'"; !seen[h] {
				seen[h] = true
				scripts += h
			}
		}
		s.csp[p] = "default-src 'none'; script-src " + scripts + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
		return nil
	})
}

func (s *Server) serveStatic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		fail(w, http.StatusMethodNotAllowed, errors.New("method not allowed"))
		return
	}
	p := strings.Trim(r.URL.Path, "/")
	if p == "" {
		p = "index.html"
	}
	code := http.StatusOK
	fi, err := fs.Stat(s.static, p)
	if err != nil || fi.IsDir() {
		p += ".html" // the export writes /run as run.html
		if _, err := fs.Stat(s.static, p); err != nil {
			p, code = "404.html", http.StatusNotFound
		}
	}
	body, err := fs.ReadFile(s.static, p)
	if err != nil {
		fail(w, http.StatusNotFound, errors.New("not found"))
		return
	}
	h := w.Header()
	if csp, ok := s.csp[p]; ok {
		h.Set("Content-Security-Policy", csp)
	}
	if strings.HasPrefix(p, "_next/static/") {
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		h.Set("Cache-Control", "no-cache")
	}
	h.Set("Content-Type", contentType(p))
	w.WriteHeader(code)
	_, _ = w.Write(body)
}

// contentType is explicit: the runtime image has no mime table and Windows
// reads its own from the registry.
func contentType(p string) string {
	switch filepath.Ext(p) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	case ".woff2":
		return "font/woff2"
	case ".json", ".webmanifest":
		return "application/json"
	case ".txt":
		return "text/plain; charset=utf-8"
	}
	return "application/octet-stream"
}
