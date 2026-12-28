package mcpbridge

import (
	"context"
	"errors"
	"os/exec"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/cloudwego/eino/components/tool"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"parrier/internal/launch"
)

type in struct {
	Text string `json:"text,omitempty"`
}

func reply(text string) *mcp.CallToolResult {
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: text}}}
}

func addTool(s *mcp.Server, name string, fn func(context.Context) string) {
	mcp.AddTool(s, &mcp.Tool{Name: name, Description: name + " tool"}, func(ctx context.Context, _ *mcp.CallToolRequest, _ in) (*mcp.CallToolResult, any, error) {
		return reply(fn(ctx)), nil, nil
	})
}

func invServer() *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: "inv", Version: "1"}, nil)
	addTool(s, "lookup_host", func(context.Context) string { return "10.0.0.1" })
	addTool(s, "list_ranges", func(context.Context) string { return "10.0.0.0/8" })
	return s
}

// serve connects each named server to an in-process go-sdk server. sessions
// collects the server sides so a test can close one.
func serve(t *testing.T, servers map[string]*mcp.Server, sessions map[string]*mcp.ServerSession) func(launch.MCPServer) (mcp.Transport, error) {
	return func(s launch.MCPServer) (mcp.Transport, error) {
		srv, ok := servers[s.Name]
		if !ok {
			return nil, errors.New("no such test server")
		}
		ct, st := mcp.NewInMemoryTransports()
		ss, err := srv.Connect(context.Background(), st, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = ss.Close() })
		if sessions != nil {
			sessions[s.Name] = ss
		}
		return ct, nil
	}
}

func httpServer(name string) launch.MCPServer {
	return launch.MCPServer{Name: name, Description: "d", Transport: "http", URL: "http://127.0.0.1:1/mcp"}
}

func connect(t *testing.T, servers []launch.MCPServer, o Options) *Manager {
	t.Helper()
	m := Connect(context.Background(), servers, o)
	t.Cleanup(func() { _ = m.Close() })
	return m
}

func names(t *testing.T, tools []tool.InvokableTool) []string {
	t.Helper()
	var out []string
	for _, tl := range tools {
		info, err := tl.Info(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, info.Name)
	}
	return out
}

func call(t *testing.T, m *Manager, name string) string {
	t.Helper()
	for _, tl := range m.Tools() {
		info, _ := tl.Info(context.Background())
		if info.Name == name {
			out, err := tl.InvokableRun(context.Background(), `{}`)
			if err != nil {
				t.Fatalf("InvokableRun returned an error, want ERROR: text: %v", err)
			}
			return out
		}
	}
	t.Fatalf("no tool %s in %v", name, names(t, m.Tools()))
	return ""
}

func TestConnectListsNamespacedTools(t *testing.T) {
	m := connect(t, []launch.MCPServer{httpServer("inv")}, Options{
		Transport: serve(t, map[string]*mcp.Server{"inv": invServer()}, nil),
	})
	got := names(t, m.Tools())
	slices.Sort(got)
	want := []string{"mcp_inv__list_ranges", "mcp_inv__lookup_host"}
	if !slices.Equal(got, want) {
		t.Fatalf("tools = %v, want %v", got, want)
	}
	st := m.Statuses()
	if len(st) != 1 || st[0].Error != "" || st[0].Name != "inv" || st[0].Transport != "http" {
		t.Fatalf("statuses = %+v", st)
	}
	stTools := slices.Clone(st[0].Tools)
	slices.Sort(stTools)
	if !slices.Equal(stTools, want) {
		t.Fatalf("status tools = %v, want %v", stTools, want)
	}
	if remote := slices.Sorted(slices.Values(st[0].RemoteTools)); !slices.Equal(remote, []string{"list_ranges", "lookup_host"}) {
		t.Fatalf("remote tools = %v", remote)
	}
	if out := call(t, m, "mcp_inv__lookup_host"); out != "10.0.0.1" {
		t.Fatalf("call = %q", out)
	}
	if !IsMCPTool("mcp_inv__lookup_host") || IsMCPTool("http_request") {
		t.Fatal("IsMCPTool")
	}
}

func TestAllowedTools(t *testing.T) {
	s := httpServer("inv")
	s.AllowedTools = []string{"lookup_host"}
	m := connect(t, []launch.MCPServer{s}, Options{
		Transport: serve(t, map[string]*mcp.Server{"inv": invServer()}, nil),
	})
	if got := names(t, m.Tools()); !slices.Equal(got, []string{"mcp_inv__lookup_host"}) {
		t.Fatalf("tools = %v", got)
	}
}

func TestCallBoundsOutput(t *testing.T) {
	srv := mcp.NewServer(&mcp.Implementation{Name: "big", Version: "1"}, nil)
	addTool(srv, "dump", func(context.Context) string { return strings.Repeat("x", 10<<10) })
	m := connect(t, []launch.MCPServer{httpServer("big")}, Options{
		Transport: serve(t, map[string]*mcp.Server{"big": srv}, nil),
		Bound:     func(s string) string { return "B:" + s[:10] },
	})
	if out := call(t, m, "mcp_big__dump"); !strings.HasPrefix(out, "B:") {
		t.Fatalf("output not bounded: %.40q", out)
	}
}

func TestCallTimeout(t *testing.T) {
	srv := mcp.NewServer(&mcp.Implementation{Name: "slow", Version: "1"}, nil)
	addTool(srv, "nap", func(ctx context.Context) string {
		select {
		case <-time.After(2 * time.Second):
		case <-ctx.Done():
		}
		return "late"
	})
	s := httpServer("slow")
	s.CallTimeoutSecs = 1
	m := connect(t, []launch.MCPServer{s}, Options{Transport: serve(t, map[string]*mcp.Server{"slow": srv}, nil)})
	start := time.Now()
	out := call(t, m, "mcp_slow__nap")
	if !strings.HasPrefix(out, "ERROR:") || !strings.Contains(out, "timed out") {
		t.Fatalf("out = %q", out)
	}
	if time.Since(start) > 1900*time.Millisecond {
		t.Fatalf("call took %v", time.Since(start))
	}
}

func TestFailedServerSkipped(t *testing.T) {
	m := connect(t, []launch.MCPServer{httpServer("inv"), httpServer("gone")}, Options{
		Transport: serve(t, map[string]*mcp.Server{"inv": invServer()}, nil),
	})
	for _, n := range names(t, m.Tools()) {
		if !strings.HasPrefix(n, "mcp_inv__") {
			t.Fatalf("unexpected tool %s", n)
		}
	}
	st := m.Statuses()
	if len(st) != 2 || st[0].Error != "" || st[1].Name != "gone" || st[1].Error == "" || len(st[1].Tools) != 0 {
		t.Fatalf("statuses = %+v", st)
	}
}

func TestStartTimeout(t *testing.T) {
	silent := func(launch.MCPServer) (mcp.Transport, error) {
		ct, st := mcp.NewInMemoryTransports()
		conn, err := st.Connect(context.Background())
		if err != nil {
			return nil, err
		}
		t.Cleanup(func() { _ = conn.Close() })
		go func() { // read and never answer
			for {
				if _, err := conn.Read(context.Background()); err != nil {
					return
				}
			}
		}()
		return ct, nil
	}
	start := time.Now()
	m := connect(t, []launch.MCPServer{httpServer("mute")}, Options{Transport: silent, StartTimeout: 100 * time.Millisecond})
	if el := time.Since(start); el > time.Second {
		t.Fatalf("Connect took %v", el)
	}
	if st := m.Statuses(); len(st) != 1 || st[0].Error == "" {
		t.Fatalf("statuses = %+v", st)
	}
	if len(m.Tools()) != 0 {
		t.Fatal("tools from a server that never started")
	}
}

func TestDeadServer(t *testing.T) {
	sessions := map[string]*mcp.ServerSession{}
	m := connect(t, []launch.MCPServer{httpServer("inv")}, Options{
		Transport: serve(t, map[string]*mcp.Server{"inv": invServer()}, sessions),
	})
	_ = sessions["inv"].Close()
	out := call(t, m, "mcp_inv__lookup_host")
	if !strings.HasPrefix(out, "ERROR: MCP server inv exited:") {
		t.Fatalf("out = %q", out)
	}
	if out := call(t, m, "mcp_inv__list_ranges"); !strings.HasPrefix(out, "ERROR: MCP server inv exited:") {
		t.Fatalf("second call = %q", out)
	}
}

func TestNameCollisionAfterTruncate(t *testing.T) {
	long := strings.Repeat("a", 70)
	srv := mcp.NewServer(&mcp.Implementation{Name: "c", Version: "1"}, nil)
	addTool(srv, long+"_one", func(context.Context) string { return "one" })
	addTool(srv, long+"_two", func(context.Context) string { return "two" })
	m := connect(t, []launch.MCPServer{httpServer("c")}, Options{Transport: serve(t, map[string]*mcp.Server{"c": srv}, nil)})
	got := names(t, m.Tools())
	if len(got) != 2 || got[0] == got[1] {
		t.Fatalf("tools = %v", got)
	}
	for _, n := range got {
		if len(n) > 64 {
			t.Fatalf("%s is %d chars", n, len(n))
		}
	}
	if !strings.HasSuffix(got[1], "_2") {
		t.Fatalf("second = %s, want _2 suffix", got[1])
	}
	// Each name still reaches its own remote tool.
	if a, b := call(t, m, got[0]), call(t, m, got[1]); a == b {
		t.Fatalf("both names call the same tool: %q", a)
	}
}

func TestStdioWithoutSandbox(t *testing.T) {
	s := launch.MCPServer{Name: "local", Description: "d", Transport: "stdio", Command: "server"}
	m := connect(t, []launch.MCPServer{s}, Options{})
	if st := m.Statuses(); len(st) != 1 || !strings.Contains(st[0].Error, "no sandbox") {
		t.Fatalf("statuses = %+v", st)
	}
}

func TestEnvList(t *testing.T) {
	env, warn := envList(map[string]string{"B": "2", "A": "1", "": "s3cret-a", "C=D": "s3cret-b"})
	if !slices.Equal(env, []string{"A=1", "B=2"}) {
		t.Fatalf("env = %v", env)
	}
	if len(warn) != 2 {
		t.Fatalf("warnings = %v", warn)
	}
	for _, w := range warn {
		if strings.Contains(w, "s3cret") {
			t.Fatalf("warning leaks a value: %q", w)
		}
	}
}

type fakeStdio struct{ stopped []string }

func (f *fakeStdio) MCPContainerName(server string) string { return "parrier-run-mcp-" + server }
func (f *fakeStdio) StdioCommand(context.Context, string, []string, string, ...string) *exec.Cmd {
	panic("the transport seam replaces the command")
}
func (f *fakeStdio) StopSession(name string) { f.stopped = append(f.stopped, name) }

func TestCloseStopsStdioContainer(t *testing.T) {
	f := &fakeStdio{}
	s := launch.MCPServer{Name: "inv", Description: "d", Transport: "stdio", Command: "server"}
	m := Connect(context.Background(), []launch.MCPServer{s}, Options{
		Stdio: f, Transport: serve(t, map[string]*mcp.Server{"inv": invServer()}, nil),
	})
	if len(m.Tools()) != 2 {
		t.Fatalf("statuses = %+v", m.Statuses())
	}
	if err := m.Close(); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(f.stopped, "parrier-run-mcp-inv") {
		t.Fatalf("stopped = %v", f.stopped)
	}
}

func TestListFailureLeavesNoTools(t *testing.T) {
	srv := mcp.NewServer(&mcp.Implementation{Name: "flaky", Version: "1"}, &mcp.ServerOptions{PageSize: 1})
	addTool(srv, "first", func(context.Context) string { return "1" })
	addTool(srv, "second", func(context.Context) string { return "2" })
	lists := 0
	srv.AddReceivingMiddleware(func(next mcp.MethodHandler) mcp.MethodHandler {
		return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
			if method == "tools/list" {
				if lists++; lists > 1 {
					return nil, errors.New("page two broke")
				}
			}
			return next(ctx, method, req)
		}
	})
	m := connect(t, []launch.MCPServer{httpServer("flaky")}, Options{Transport: serve(t, map[string]*mcp.Server{"flaky": srv}, nil)})
	if got := names(t, m.Tools()); len(got) != 0 {
		t.Fatalf("tools = %v", got)
	}
	st := m.Statuses()
	if len(st) != 1 || st[0].Error == "" || len(st[0].Tools) != 0 || lists != 2 {
		t.Fatalf("statuses = %+v, lists = %d", st, lists)
	}
}

func TestAllowedToolNotOffered(t *testing.T) {
	s := httpServer("inv")
	s.AllowedTools = []string{"lookup_host", "no_such_tool"}
	m := connect(t, []launch.MCPServer{s}, Options{Transport: serve(t, map[string]*mcp.Server{"inv": invServer()}, nil)})
	w := m.Statuses()[0].Warnings
	if len(w) != 1 || !strings.Contains(w[0], "no_such_tool") {
		t.Fatalf("warnings = %v", w)
	}
}

// The real error comes last, after npm noise: the tail is what is kept.
func TestCappedBufferKeepsTail(t *testing.T) {
	b := &cappedBuffer{max: 8}
	for _, p := range []string{"npm warn ", "deprecated ", "E404 pkg"} {
		if n, err := b.Write([]byte(p)); n != len(p) || err != nil {
			t.Fatalf("Write = %d, %v", n, err)
		}
	}
	if got := b.String(); got != "E404 pkg" {
		t.Fatalf("kept %q, want the last 8 bytes", got)
	}
	if _, _ = b.Write([]byte("0123456789")); b.String() != "23456789" {
		t.Fatalf("one oversized write kept %q", b.String())
	}
}
