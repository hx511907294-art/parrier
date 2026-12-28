package mcpbridge

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/cloudwego/eino/components/tool"
	"github.com/cloudwego/eino/schema"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"parrier/internal/launch"
)

type plainTool struct{}

func (plainTool) Info(context.Context) (*schema.ToolInfo, error) {
	return &schema.ToolInfo{Name: "exec"}, nil
}
func (plainTool) InvokableRun(context.Context, string, ...tool.Option) (string, error) {
	return "ok", nil
}

func invManager(t *testing.T, o Options) (*Manager, map[string]*mcp.ServerSession) {
	t.Helper()
	sessions := map[string]*mcp.ServerSession{}
	o.Transport = serve(t, map[string]*mcp.Server{"inv": invServer()}, sessions)
	srv := httpServer("inv")
	srv.Description = "Asset inventory."
	return connect(t, []launch.MCPServer{srv}, o), sessions
}

func TestCountedIgnoresNonMCP(t *testing.T) {
	m, _ := invManager(t, Options{})
	var exec tool.InvokableTool = plainTool{}
	if got := m.Counted(exec); got != exec {
		t.Fatal("a non-MCP tool was wrapped")
	}
	if got := (*Manager)(nil).Counted(exec); got != exec {
		t.Fatal("a nil manager wrapped a tool")
	}
	if (*Manager)(nil).Usage() != nil {
		t.Fatal("nil manager usage")
	}
}

func TestCountedCounts(t *testing.T) {
	m, _ := invManager(t, Options{})
	if u := m.Usage(); len(u) != 1 || u[0].Name != "inv" || u[0].Description != "Asset inventory." || u[0].Calls != 0 || !u[0].Available {
		t.Fatalf("usage = %+v", u)
	}
	for _, tl := range m.Tools() {
		if _, err := m.Counted(tl).InvokableRun(context.Background(), `{}`); err != nil {
			t.Fatal(err)
		}
	}
	if u := m.Usage(); u[0].Calls != 2 {
		t.Fatalf("calls = %d, want 2", u[0].Calls)
	}
}

func waitUnavailable(t *testing.T, m *Manager) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for m.Usage()[0].Available {
		if time.Now().After(deadline) {
			t.Fatal("server still available after it exited")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestUsageMarksExited(t *testing.T) {
	m, sessions := invManager(t, Options{})
	if m.Usage()[0].Exited {
		t.Fatal("a live server is marked exited")
	}
	_ = sessions["inv"].Close()
	waitUnavailable(t, m)
	if !m.Usage()[0].Exited {
		t.Fatalf("usage = %+v, want Exited", m.Usage())
	}
}

// A server whose allowed_tools leave nothing to call must never block finish.
func TestUsageZeroToolsUnavailable(t *testing.T) {
	srv := httpServer("inv")
	srv.AllowedTools = []string{"not_offered"}
	m := connect(t, []launch.MCPServer{srv}, Options{Transport: serve(t, map[string]*mcp.Server{"inv": invServer()}, nil)})
	if u := m.Usage(); len(u) != 1 || u[0].Available || u[0].Exited {
		t.Fatalf("usage = %+v", u)
	}
}

func TestUsageFailedServerUnavailable(t *testing.T) {
	m := connect(t, []launch.MCPServer{httpServer("down")}, Options{Transport: serve(t, nil, nil)})
	if u := m.Usage(); len(u) != 1 || u[0].Available || u[0].Exited {
		t.Fatalf("usage = %+v", u)
	}
}

func TestOnExitReportsDeath(t *testing.T) {
	var mu sync.Mutex
	var got []string
	m, sessions := invManager(t, Options{OnExit: func(name, errText string) {
		mu.Lock()
		defer mu.Unlock()
		got = append(got, name+"|"+errText)
	}})
	_ = sessions["inv"].Close()
	waitUnavailable(t, m)
	_ = m.Close()
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 1 || !strings.HasPrefix(got[0], "inv|MCP server inv exited") {
		t.Fatalf("OnExit calls = %q", got)
	}
}

func TestOnExitSilentOnClose(t *testing.T) {
	called := false
	m, _ := invManager(t, Options{OnExit: func(string, string) { called = true }})
	_ = m.Close()
	if called {
		t.Fatal("OnExit fired for an orderly Close")
	}
}
