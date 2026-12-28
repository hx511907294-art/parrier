// Package mcpbridge connects a run to its operator-configured MCP servers and
// exposes each discovered tool as a namespaced Eino tool,
// mcp_<server>__<tool>. A server that cannot start is reported in Statuses and
// skipped; a server that dies mid-run is not restarted, its calls report the
// exit.
//
// Server env and header values are secrets: they never appear in an error,
// status or warning.
package mcpbridge

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/cloudwego/eino/components/tool"
	"github.com/cloudwego/eino/schema"
	"github.com/eino-contrib/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"parrier/internal/launch"
)

const (
	DefaultStartTimeout  = 30 * time.Second
	DefaultCallTimeout   = 60 * time.Second
	DefaultMaxConcurrent = 4
	maxToolNameLen       = 64
	stderrMax            = 4 << 10
)

var invalidToolName = regexp.MustCompile(`[^a-zA-Z0-9_-]`)

// IsMCPTool reports whether a tool name came from an MCP server.
func IsMCPTool(name string) bool { return strings.HasPrefix(name, "mcp_") }

// Stdio runs stdio servers in sandbox containers; *sandbox.Executor
// implements it.
type Stdio interface {
	MCPContainerName(server string) string
	StdioCommand(ctx context.Context, name string, env []string, program string, args ...string) *exec.Cmd
	StopSession(name string)
}

// Options configures Connect.
type Options struct {
	Stdio        Stdio                                         // nil: stdio servers fail with "no sandbox"
	Bound        func(string) string                           // sandbox.BoundOutput bound to the workspace
	StartTimeout time.Duration                                 // 0 = 30s
	Transport    func(launch.MCPServer) (mcp.Transport, error) // test seam; nil = real
	// OnExit runs once when a connected server dies mid-run (not on Close),
	// with the redacted exit text.
	OnExit func(name, errText string)
}

// Status is the connection result for one server.
type Status struct {
	Name      string   `json:"name"`
	Transport string   `json:"transport"`
	Tools     []string `json:"tools,omitempty"`
	// RemoteTools are the same tools under the server's own names, the ones
	// allowed_tools matches.
	RemoteTools []string `json:"-"`
	Error       string   `json:"error,omitempty"`
	Warnings    []string `json:"warnings,omitempty"`
}

// Manager owns the live sessions and the tools discovered from them.
type Manager struct {
	servers []*server
	tools   []tool.InvokableTool
	byTool  map[string]*server
}

// server is the per-server state: its session, container, stderr and
// liveness.
type server struct {
	cfg       launch.MCPServer
	stop      func(string) // StopSession, nil for http
	container string
	stderr    *cappedBuffer // nil for http
	session   *mcp.ClientSession
	sem       chan struct{}
	timeout   time.Duration
	watched   chan struct{} // closed when the session ends
	remote    []*mcp.Tool   // discovered, before naming
	status    Status
	onExit    func(name, errText string)
	calls     atomic.Int64

	mu     sync.Mutex
	dead   bool
	closed bool
}

// Connect starts every server concurrently. It never fails: a server that does
// not come up is in Statuses with Error set and contributes no tools.
func Connect(ctx context.Context, servers []launch.MCPServer, o Options) *Manager {
	if o.StartTimeout <= 0 {
		o.StartTimeout = DefaultStartTimeout
	}
	if o.Bound == nil {
		o.Bound = func(s string) string { return s }
	}
	m := &Manager{servers: make([]*server, len(servers)), byTool: map[string]*server{}}
	var wg sync.WaitGroup
	for i, cfg := range servers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			m.servers[i] = start(ctx, cfg, o)
		}()
	}
	wg.Wait()
	// OnExit is armed only now, so a server that fails while starting is
	// reported once, by its status error.
	for _, s := range m.servers {
		if s.status.Error == "" && o.OnExit != nil {
			s.mu.Lock()
			s.onExit = o.OnExit
			dead := s.dead
			s.mu.Unlock()
			if dead {
				s.reportExit(o.OnExit)
			}
		}
	}

	used := map[string]bool{}
	for _, s := range m.servers {
		for _, t := range s.remote {
			mt, err := s.wrap(t, unique(used, namespacedName(s.cfg.Name, t.Name)), o.Bound)
			if err != nil {
				s.status.Warnings = append(s.status.Warnings, fmt.Sprintf("tool %s skipped: %v", t.Name, err))
				continue
			}
			s.status.Tools = append(s.status.Tools, mt.name)
			s.status.RemoteTools = append(s.status.RemoteTools, t.Name)
			m.tools = append(m.tools, mt)
			m.byTool[mt.name] = s
		}
		s.remote = nil
	}
	return m
}

func start(ctx context.Context, cfg launch.MCPServer, o Options) *server {
	s := &server{
		cfg: cfg, sem: make(chan struct{}, DefaultMaxConcurrent),
		timeout: DefaultCallTimeout,
		status:  Status{Name: cfg.Name, Transport: cfg.Transport},
	}
	if cfg.CallTimeoutSecs > 0 {
		s.timeout = time.Duration(cfg.CallTimeoutSecs) * time.Second
	}
	if cfg.Transport == "stdio" && o.Stdio != nil {
		s.stop = o.Stdio.StopSession
		s.container = o.Stdio.MCPContainerName(cfg.Name)
	}
	transport, err := s.transport(ctx, o)
	if err == nil {
		err = s.connect(ctx, transport, o.StartTimeout)
	}
	if err != nil {
		s.status.Error = s.describe(err)
		s.close()
	}
	return s
}

func (s *server) transport(ctx context.Context, o Options) (mcp.Transport, error) {
	if o.Transport != nil {
		return o.Transport(s.cfg)
	}
	switch s.cfg.Transport {
	case "stdio":
		if o.Stdio == nil {
			return nil, errors.New("no sandbox to run a stdio server in")
		}
		env, warnings := envList(s.cfg.Env)
		s.status.Warnings = append(s.status.Warnings, warnings...)
		// ctx, not the start timeout: the command lives as long as the run.
		cmd := o.Stdio.StdioCommand(ctx, s.container, env, s.cfg.Command, s.cfg.Args...)
		s.stderr = &cappedBuffer{max: stderrMax}
		cmd.Stderr = s.stderr
		return &mcp.CommandTransport{Command: cmd, TerminateDuration: 2 * time.Second}, nil
	case "http":
		client := &http.Client{Transport: headerTransport{headers: s.cfg.Headers, base: http.DefaultTransport}}
		return &mcp.StreamableClientTransport{Endpoint: s.cfg.URL, HTTPClient: client, DisableStandaloneSSE: true}, nil
	}
	return nil, fmt.Errorf("transport %q is not stdio or http", s.cfg.Transport)
}

func (s *server) connect(ctx context.Context, t mcp.Transport, timeout time.Duration) error {
	startCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	client := mcp.NewClient(&mcp.Implementation{Name: "parrier", Version: "0.1.0"}, nil)
	session, err := client.Connect(startCtx, t, nil)
	if err != nil {
		return startErr(startCtx, timeout, err)
	}
	s.session = session
	s.watched = make(chan struct{})
	go func() {
		_ = session.Wait()
		s.exited()
		close(s.watched)
	}()
	allowed := map[string]bool{}
	for _, name := range s.cfg.AllowedTools {
		allowed[strings.TrimSpace(name)] = true
	}
	// Collected locally: a listing that fails partway must leave no tools.
	var remote []*mcp.Tool
	matched := map[string]bool{}
	for t, err := range session.Tools(startCtx, nil) {
		if err != nil {
			return startErr(startCtx, timeout, fmt.Errorf("list tools: %w", err))
		}
		if t == nil || t.Name == "" || (len(allowed) > 0 && !allowed[t.Name]) {
			continue
		}
		matched[t.Name] = true
		remote = append(remote, t)
	}
	for _, name := range s.cfg.AllowedTools {
		name = strings.TrimSpace(name)
		if !matched[name] {
			matched[name] = true // warn once per name
			s.status.Warnings = append(s.status.Warnings, fmt.Sprintf("allowed tool %q is not offered by the server", name))
		}
	}
	s.remote = remote
	return nil
}

func startErr(ctx context.Context, timeout time.Duration, err error) error {
	if ctx.Err() != nil {
		return fmt.Errorf("did not start within %v: %w", timeout, err)
	}
	return err
}

// exited records that the session ended. A server that died on its own has its
// container removed now, not at Close.
func (s *server) exited() {
	s.mu.Lock()
	s.dead = true
	closed, onExit := s.closed, s.onExit
	s.mu.Unlock()
	if closed {
		return
	}
	if s.stop != nil {
		s.stop(s.container)
	}
	if onExit != nil {
		s.reportExit(onExit)
	}
}

func (s *server) reportExit(onExit func(name, errText string)) {
	onExit(s.cfg.Name, strings.TrimPrefix(s.exitedText(), "ERROR: "))
}

func (s *server) isDead() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.dead
}

func (s *server) close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	s.mu.Unlock()
	var err error
	if s.session != nil {
		err = s.session.Close()
		<-s.watched
	}
	if s.stop != nil {
		s.stop(s.container)
	}
	return err
}

// describe turns an error into status text: the server name, the error and the
// stderr tail, with any secret value scrubbed out.
func (s *server) describe(err error) string {
	msg := "MCP server " + s.cfg.Name + ": " + err.Error()
	if tail := s.stderrTail(); tail != "" {
		msg += ": " + tail
	}
	return s.redact(msg)
}

func (s *server) stderrTail() string {
	if s.stderr == nil {
		return ""
	}
	return strings.TrimSpace(s.stderr.String())
}

// redact removes the URL (it can carry a token) and every env and header value
// from text that came from a transport or the server.
func (s *server) redact(msg string) string {
	secrets := []string{s.cfg.URL}
	for _, v := range s.cfg.Env {
		secrets = append(secrets, v)
	}
	for _, v := range s.cfg.Headers {
		secrets = append(secrets, v)
	}
	// Longest first, so a secret containing another is removed whole.
	sort.Slice(secrets, func(i, j int) bool { return len(secrets[i]) > len(secrets[j]) })
	for _, v := range secrets {
		if len(v) >= 4 { // ponytail: shorter values would mangle ordinary text
			msg = strings.ReplaceAll(msg, v, "[redacted]")
		}
	}
	return msg
}

func (s *server) exitedText() string {
	return "ERROR: MCP server " + s.cfg.Name + " exited: " + s.redact(s.stderrTail())
}

// envList is the stdio container's env: KEY=value, sorted by key. A key that is
// empty or contains "=" is skipped, since docker would read "-e NAME" as
// "copy NAME from the engine's env"; the warning names the key only.
func envList(env map[string]string) ([]string, []string) {
	keys := make([]string, 0, len(env))
	for k := range env {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var out, warnings []string
	for _, k := range keys {
		if k == "" || strings.Contains(k, "=") {
			warnings = append(warnings, fmt.Sprintf("env key %q skipped: empty or contains =", k))
			continue
		}
		out = append(out, k+"="+env[k])
	}
	return out, warnings
}

// Tools returns every discovered tool in server, then server's tool order.
func (m *Manager) Tools() []tool.InvokableTool {
	if m == nil {
		return nil
	}
	return append([]tool.InvokableTool(nil), m.tools...)
}

// Statuses reports each server's result in configuration order.
func (m *Manager) Statuses() []Status {
	if m == nil {
		return nil
	}
	out := make([]Status, 0, len(m.servers))
	for _, s := range m.servers {
		st := s.status
		st.Tools = append([]string(nil), st.Tools...)
		st.RemoteTools = append([]string(nil), st.RemoteTools...)
		st.Warnings = append([]string(nil), st.Warnings...)
		out = append(out, st)
	}
	return out
}

// Close ends every session and removes every stdio container.
func (m *Manager) Close() error {
	if m == nil {
		return nil
	}
	var first error
	for _, s := range m.servers {
		if err := s.close(); err != nil && first == nil {
			first = err
		}
	}
	return first
}

type headerTransport struct {
	headers map[string]string
	base    http.RoundTripper
}

func (t headerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if len(t.headers) == 0 {
		return t.base.RoundTrip(req)
	}
	cpy := req.Clone(req.Context())
	for k, v := range t.headers {
		cpy.Header.Set(k, v)
	}
	return t.base.RoundTrip(cpy)
}

// cappedBuffer keeps the last max bytes written.
type cappedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
	max int
}

func (b *cappedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	n := len(p)
	_, _ = b.buf.Write(p)
	if b.max > 0 && b.buf.Len() > b.max {
		// Keep the tail: the real error comes after npm's noise.
		b.buf.Next(b.buf.Len() - b.max)
	}
	return n, nil
}

func (b *cappedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func withCallSlot[T any](ctx context.Context, sem chan struct{}, timeout time.Duration, fn func(context.Context) (T, error)) (T, error) {
	var zero T
	if timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, timeout)
		defer cancel()
	}
	select {
	case sem <- struct{}{}:
		defer func() { <-sem }()
	case <-ctx.Done():
		return zero, ctx.Err()
	}
	return fn(ctx)
}

func namespacedName(server, toolName string) string {
	return truncateName("mcp_" + server + "__" + invalidToolName.ReplaceAllString(toolName, "_"))
}

func truncateName(name string) string {
	if len(name) > maxToolNameLen {
		return name[:maxToolNameLen]
	}
	return name
}

// unique returns name, or name with a _2, _3... suffix that still fits the
// length limit, and marks it used.
func unique(used map[string]bool, name string) string {
	out := name
	for i := 2; used[out]; i++ {
		suffix := "_" + strconv.Itoa(i)
		out = name[:min(len(name), maxToolNameLen-len(suffix))] + suffix
	}
	used[out] = true
	return out
}

type mcpTool struct {
	srv        *server
	remoteName string
	name       string
	desc       string
	params     *schema.ParamsOneOf
	bound      func(string) string
}

func (s *server) wrap(t *mcp.Tool, name string, bound func(string) string) (*mcpTool, error) {
	raw, err := json.Marshal(t.InputSchema)
	if err != nil {
		return nil, fmt.Errorf("input schema: %w", err)
	}
	var params jsonschema.Schema
	if string(raw) != "null" && string(raw) != "{}" {
		if err := json.Unmarshal(raw, &params); err != nil {
			return nil, fmt.Errorf("input schema: %w", err)
		}
	}
	desc := strings.TrimSpace(t.Description)
	if desc == "" {
		desc = "MCP tool " + t.Name
	}
	desc += "\n\nMCP server: " + s.cfg.Name + ". A timeout or a server exit is reported as ERROR."
	return &mcpTool{
		srv: s, remoteName: t.Name, name: name, desc: desc,
		params: schema.NewParamsOneOfByJSONSchema(&params), bound: bound,
	}, nil
}

func (t *mcpTool) Info(context.Context) (*schema.ToolInfo, error) {
	return &schema.ToolInfo{Name: t.name, Desc: t.desc, ParamsOneOf: t.params}, nil
}

// InvokableRun reports every failure as "ERROR: ..." text, the convention the
// agents read, never as a Go error.
func (t *mcpTool) InvokableRun(ctx context.Context, argumentsInJSON string, _ ...tool.Option) (string, error) {
	s := t.srv
	if s.isDead() {
		return s.exitedText(), nil
	}
	var args any
	if strings.TrimSpace(argumentsInJSON) != "" {
		if err := json.Unmarshal([]byte(argumentsInJSON), &args); err != nil {
			return "ERROR: MCP tool " + t.name + " arguments are not valid JSON: " + err.Error(), nil
		}
	}
	result, err := withCallSlot(ctx, s.sem, s.timeout, func(ctx context.Context) (*mcp.CallToolResult, error) {
		return s.session.CallTool(ctx, &mcp.CallToolParams{Name: t.remoteName, Arguments: args})
	})
	switch {
	case err == nil:
	case connectionLost(err) || s.isDead():
		// The call can fail before the watcher has recorded the death; wait
		// for it so the stderr tail is complete and later calls see it.
		select {
		case <-s.watched:
		case <-time.After(time.Second):
		}
		return s.exitedText(), nil
	case errors.Is(err, context.DeadlineExceeded) && ctx.Err() == nil:
		return fmt.Sprintf("ERROR: MCP tool %s timed out after %v", t.name, s.timeout), nil
	default:
		return "ERROR: MCP tool " + t.name + " failed: " + s.redact(err.Error()), nil
	}
	text := formatResult(result)
	if result.IsError {
		return "ERROR: MCP tool " + t.name + " returned an error: " + t.bound(text), nil
	}
	if text == "" {
		return "(no output)", nil
	}
	return t.bound(text), nil
}

// connectionLost reports a call that failed because the server's end of the
// transport is gone.
func connectionLost(err error) bool {
	return errors.Is(err, mcp.ErrConnectionClosed) || errors.Is(err, io.ErrClosedPipe) || errors.Is(err, io.EOF)
}

func formatResult(result *mcp.CallToolResult) string {
	if result == nil {
		return ""
	}
	var parts []string
	for _, content := range result.Content {
		switch c := content.(type) {
		case *mcp.TextContent:
			parts = append(parts, c.Text)
		default:
			data, err := json.Marshal(content)
			if err != nil {
				parts = append(parts, fmt.Sprintf("%v", content))
			} else {
				parts = append(parts, string(data))
			}
		}
	}
	if result.StructuredContent != nil {
		data, err := json.Marshal(result.StructuredContent)
		if err == nil {
			parts = append(parts, string(data))
		}
	}
	return strings.Join(parts, "\n")
}
