package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"parrier/internal/launch"
)

// The probe prints one JSON line on stdout and leaves no scratch folder,
// whatever goes wrong. (A working connection needs Docker; mcpbridge tests
// cover that part.)
func TestMCPProbeFailures(t *testing.T) {
	t.Setenv("PARRIER_HOST_RUNS_DIR", "")
	for _, c := range []struct{ in, want string }{
		{`not json`, `{"error":"the server settings are not valid JSON"}`},
		{`{"name":"Bad"}`, `{"error":"name must be 1-32 characters of a-z, 0-9, _ or -"}`},
		{`{"name":"inv","description":"d","transport":"stdio","command":"x","env":{"TOKEN":"s3cret"}}`, `PARRIER_HOST_RUNS_DIR is not set`},
	} {
		runs := t.TempDir()
		var out bytes.Buffer
		if code := mcpProbe([]string{"--output", runs}, strings.NewReader(c.in), &out); code != 0 {
			t.Errorf("%s: exit %d", c.in, code)
		}
		got := strings.TrimSpace(out.String())
		if !strings.HasPrefix(got, `{"error":"`) || !strings.Contains(got, c.want) || strings.Contains(got, "s3cret") {
			t.Errorf("%s: stdout %s", c.in, got)
		}
		if left, _ := os.ReadDir(runs); len(left) != 0 {
			t.Errorf("%s: left %v", c.in, left)
		}
	}
}

// A working server answers with its own tool names, the ones allowed_tools
// matches, and the scratch folder the dashboard named is gone afterwards.
func TestMCPProbeListsRemoteNames(t *testing.T) {
	srv := mcp.NewServer(&mcp.Implementation{Name: "inv", Version: "1"}, nil)
	mcp.AddTool(srv, &mcp.Tool{Name: "lookup"}, func(context.Context, *mcp.CallToolRequest, struct{}) (*mcp.CallToolResult, any, error) {
		return &mcp.CallToolResult{}, nil, nil
	})
	probeTransport = func(launch.MCPServer) (mcp.Transport, error) {
		ct, st := mcp.NewInMemoryTransports()
		if _, err := srv.Connect(context.Background(), st, nil); err != nil {
			return nil, err
		}
		return ct, nil
	}
	t.Cleanup(func() { probeTransport = nil })
	runs := t.TempDir()
	t.Setenv("PARRIER_HOST_RUNS_DIR", "/host/runs")
	scratch := filepath.Join(runs, ".mcp-probe-abc123")
	if err := os.MkdirAll(scratch, 0o755); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	in := `{"name":"inv","description":"d","transport":"http","url":"http://127.0.0.1:1/mcp"}`
	mcpProbe([]string{"--scratch", scratch}, strings.NewReader(in), &out)
	if got := strings.TrimSpace(out.String()); got != `{"tools":["lookup"]}` {
		t.Errorf("stdout %s", got)
	}
	if _, err := os.Stat(scratch); !os.IsNotExist(err) {
		t.Errorf("scratch left: %v", err)
	}
}
