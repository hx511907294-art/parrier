package web

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"parrier/internal/launch"
)

// fakeProbe stands in for "parrier mcp-probe": it keeps what it was given on
// stdin in the runs folder and lists one tool.
func fakeProbe(args []string) {
	in, _ := io.ReadAll(os.Stdin)
	scratch := flagValue(args, "--scratch")
	if _, err := os.Stat(scratch); err != nil {
		fmt.Println(`{"error":"no scratch folder"}`)
		return
	}
	_ = os.WriteFile(filepath.Join(filepath.Dir(scratch), "probe-stdin.json"), in, 0o644)
	if os.Getenv(probeHangEnv) != "" {
		time.Sleep(30 * time.Second) // killed before it can clean up
	}
	fmt.Println(`{"tools":["x"]}`)
}

const probeHangEnv = "PARRIER_WEB_TEST_PROBE_HANG"

func mcpServer() map[string]any {
	return map[string]any{"name": "inv", "description": "inventory", "transport": "stdio", "command": "inv-server",
		"env": map[string]string{"TOKEN": "secret-token", "OTHER": "other-value"}}
}

func (b *bench) mcpServers() []launch.MCPServer {
	b.t.Helper()
	f, err := b.s.store.Load()
	if err != nil {
		b.t.Fatal(err)
	}
	return f.MCPServers
}

func TestMCPSettingsCRUD(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	b.ok("POST", "/api/settings/mcp", mcpServer(), nil)
	if got := b.mcpServers(); len(got) != 1 || got[0].Env["TOKEN"] != "secret-token" || got[0].Enabled {
		t.Fatalf("store = %+v", got)
	}
	for _, bad := range []func(map[string]any){
		func(s map[string]any) { s["name"] = "Bad Name" },
		func(s map[string]any) {}, // duplicate
		func(s map[string]any) { s["name"] = "e1"; s["env"] = map[string]string{"A=B": "v"} },
		func(s map[string]any) { s["name"] = "e2"; s["env"] = map[string]string{"A B": "v"} },
		func(s map[string]any) { s["name"] = "e3"; s["env"] = map[string]string{"": "v"} },
	} {
		s := mcpServer()
		bad(s)
		if w := b.do("POST", "/api/settings/mcp", s); w.Code != 400 {
			t.Errorf("POST %v = %d", s, w.Code)
		}
	}
	if got := b.mcpServers(); len(got) != 1 {
		t.Fatalf("a refused server was stored: %+v", got)
	}

	body := b.do("GET", "/api/settings", nil).Body.String()
	if strings.Contains(body, "secret-token") || strings.Contains(body, "other-value") || !strings.Contains(body, `"TOKEN"`) {
		t.Errorf("settings = %s", body)
	}
	var view struct {
		MCP []launch.MCPServer `json:"mcp_servers"`
	}
	_ = json.Unmarshal([]byte(body), &view)
	if len(view.MCP) != 1 || view.MCP[0].Env["TOKEN"] != "…" {
		t.Errorf("mcp_servers = %+v", view.MCP)
	}
	// A short secret shows nothing; a long one only its last 2 characters.
	if got := maskValues(map[string]string{"a": "0123456789abcdef", "b": "0123456789abcde"}); got["a"] != "…ef" || got["b"] != "…" {
		t.Errorf("maskValues = %v", got)
	}

	// An empty value keeps the secret, a missing key is removed.
	edit := mcpServer()
	edit["description"] = "inventory v2"
	edit["env"] = map[string]string{"TOKEN": ""}
	b.ok("PUT", "/api/settings/mcp/inv", edit, nil)
	if got := b.mcpServers()[0]; got.Env["TOKEN"] != "secret-token" || len(got.Env) != 1 || got.Description != "inventory v2" {
		t.Errorf("after PUT = %+v", got)
	}
	// A rename onto another server's name is refused.
	other := mcpServer()
	other["name"] = "other"
	b.ok("POST", "/api/settings/mcp", other, nil)
	edit["name"] = "other"
	if w := b.do("PUT", "/api/settings/mcp/inv", edit); w.Code != 400 {
		t.Errorf("rename onto a taken name = %d", w.Code)
	}
	// A saved header is never sent to a new address.
	web := map[string]any{"name": "web", "description": "d", "transport": "http", "url": "https://mcp.lab.test/mcp", "headers": map[string]string{"Authorization": "Bearer hdr-secret"}}
	b.ok("POST", "/api/settings/mcp", web, nil)
	web["url"], web["headers"] = "https://evil.invalid/mcp", map[string]string{"Authorization": ""}
	if w := b.do("PUT", "/api/settings/mcp/web", web); w.Code != 400 {
		t.Errorf("moving a saved header to a new address = %d", w.Code)
	}
	if strings.Contains(b.do("GET", "/api/settings", nil).Body.String(), "hdr-secret") {
		t.Error("settings return a header value")
	}

	b.ok("PUT", "/api/settings/mcp/inv/enabled", map[string]bool{"enabled": true}, nil)
	if !b.mcpServers()[0].Enabled {
		t.Error("enabled did not flip")
	}
	edit["name"] = "inv"
	b.ok("PUT", "/api/settings/mcp/inv", edit, nil)
	if !b.mcpServers()[0].Enabled {
		t.Error("an edit switched the server off")
	}
	b.ok("DELETE", "/api/settings/mcp/inv", nil, nil)
	for _, s := range b.mcpServers() {
		if s.Name == "inv" {
			t.Error("DELETE kept the server")
		}
	}
	if w := b.do("DELETE", "/api/settings/mcp/inv", nil); w.Code != 400 {
		t.Errorf("deleting an unknown server = %d", w.Code)
	}
}

func TestLaunchMCPRoundTrip(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	l := b.launchBody()
	l.MCP = []string{}
	if err := writeJSON(b.s.runs.launchPath("r1"), l); err != nil {
		t.Fatal(err)
	}
	got, found, err := b.s.runs.saved("r1")
	if err != nil || !found || got.MCP == nil || len(got.MCP) != 0 {
		t.Fatalf("saved = %+v %v %v", got.MCP, found, err)
	}
	for _, resume := range []bool{false, true} {
		cfg, err := b.s.runs.config("r1", got, resume)
		if err != nil || cfg.MCP == nil || len(cfg.MCP) != 0 {
			t.Errorf("resume %v: RunConfig.MCP = %#v %v", resume, cfg.MCP, err)
		}
	}
	// An old saved launch has no mcp field: the defaults.
	if err := os.WriteFile(b.s.runs.launchPath("r2"), []byte(`{"target":"https://t.test"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if old, _, _ := b.s.runs.saved("r2"); old.MCP != nil {
		t.Errorf("old launch MCP = %#v", old.MCP)
	}
	l.MCP = []string{"a,b"}
	if _, err := b.s.runs.submit(l); err == nil {
		t.Error("a server name with a comma was accepted")
	}
}

func TestMCPProbeEndpoint(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	b.ok("POST", "/api/settings/mcp", mcpServer(), nil)
	var out struct {
		Tools []string `json:"tools"`
		Error string   `json:"error"`
	}
	b.ok("POST", "/api/settings/mcp/inv/test", nil, &out)
	if len(out.Tools) != 1 || out.Tools[0] != "x" || out.Error != "" {
		t.Errorf("probe = %+v", out)
	}
	raw, err := os.ReadFile(filepath.Join(b.runs, "probe-stdin.json"))
	if err != nil {
		t.Fatal(err)
	}
	var got launch.MCPServer
	if err := json.Unmarshal(raw, &got); err != nil || got.Name != "inv" || got.Env["TOKEN"] != "secret-token" {
		t.Errorf("probe stdin = %s %v", raw, err)
	}
	if w := b.do("POST", "/api/settings/mcp/nope/test", nil); w.Code != 400 {
		t.Errorf("probing an unknown server = %d", w.Code)
	}
	if left, _ := filepath.Glob(filepath.Join(b.runs, ".mcp-probe-*")); len(left) != 0 {
		t.Errorf("scratch left: %v", left)
	}
}

// A probe that is killed (timeout, or the browser gave up) cannot clean up,
// so the dashboard removes its scratch folder and its container itself.
func TestMCPProbeKilledIsCleanedUp(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	b.ok("POST", "/api/settings/mcp", mcpServer(), nil)
	t.Setenv(probeHangEnv, "1")
	var removed []string
	b.s.removeContainer = func(name string) { removed = append(removed, name) }
	b.s.probeTimeout = 300 * time.Millisecond
	var out struct{ Error string }
	b.ok("POST", "/api/settings/mcp/inv/test", nil, &out)
	if !strings.Contains(out.Error, "did not finish") {
		t.Errorf("probe = %+v", out)
	}
	if left, _ := filepath.Glob(filepath.Join(b.runs, ".mcp-probe-*")); len(left) != 0 {
		t.Errorf("scratch left: %v", left)
	}
	if len(removed) != 1 || !strings.HasPrefix(removed[0], "parrier-mcp-probe-") || !strings.HasSuffix(removed[0], "-mcp-inv") {
		t.Errorf("containers removed: %v", removed)
	}
}
