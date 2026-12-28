package launch

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestMCPServerValidate(t *testing.T) {
	stdio := MCPServer{Name: "inv_1-a", Description: "d", Transport: "stdio", Command: "srv"}
	web := MCPServer{Name: "web", Description: "d", Transport: "http", URL: "https://mcp.example/x"}
	with := func(s MCPServer, f func(*MCPServer)) MCPServer { f(&s); return s }

	for _, tc := range []struct {
		name string
		s    MCPServer
		ok   bool
	}{
		{"stdio", stdio, true},
		{"http", web, true},
		{"32-char name", with(stdio, func(s *MCPServer) { s.Name = strings.Repeat("a", 32) }), true},
		{"1000-char description", with(stdio, func(s *MCPServer) { s.Description = strings.Repeat("é", 1000) }), true},
		{"empty name", with(stdio, func(s *MCPServer) { s.Name = "" }), false},
		{"bad name", with(stdio, func(s *MCPServer) { s.Name = "Bad Name" }), false},
		{"33-char name", with(stdio, func(s *MCPServer) { s.Name = strings.Repeat("a", 33) }), false},
		{"empty description", with(stdio, func(s *MCPServer) { s.Description = " " }), false},
		{"1001-char description", with(stdio, func(s *MCPServer) { s.Description = strings.Repeat("a", 1001) }), false},
		{"sse", with(web, func(s *MCPServer) { s.Transport = "sse" }), false},
		{"stdio without command", with(stdio, func(s *MCPServer) { s.Command = "" }), false},
		{"http without url", with(web, func(s *MCPServer) { s.URL = "" }), false},
		{"ftp url", with(web, func(s *MCPServer) { s.URL = "ftp://x" }), false},
		{"url without host", with(web, func(s *MCPServer) { s.URL = "http://" }), false},
		{"negative timeout", with(stdio, func(s *MCPServer) { s.CallTimeoutSecs = -1 }), false},
	} {
		if err := tc.s.Validate(); (err == nil) != tc.ok {
			t.Errorf("%s: Validate() = %v, want ok=%v", tc.name, err, tc.ok)
		}
	}
}

func TestSelectMCP(t *testing.T) {
	srv := func(name string, enabled bool) MCPServer {
		return MCPServer{Name: name, Description: "d", Enabled: enabled, Transport: "stdio", Command: "srv"}
	}
	all := []MCPServer{srv("a", true), srv("b", false), srv("c", true), {Name: "bad", Enabled: true}}

	for _, tc := range []struct {
		selection string
		want      []string
		warn      string
	}{
		{"", []string{"a", "c"}, "bad"},
		{" NONE ", nil, ""},
		{"b, a", []string{"b", "a"}, ""},
		{"a,a,,", []string{"a"}, ""},
		{"a,zzz", []string{"a"}, "zzz"},
		{"bad", nil, "bad"},
	} {
		chosen, warnings := SelectMCP(all, tc.selection)
		var got []string
		for _, s := range chosen {
			got = append(got, s.Name)
		}
		if !reflect.DeepEqual(got, tc.want) {
			t.Errorf("SelectMCP(%q) chose %v, want %v", tc.selection, got, tc.want)
		}
		if tc.warn == "" && len(warnings) != 0 {
			t.Errorf("SelectMCP(%q) warnings = %q, want none", tc.selection, warnings)
		}
		if tc.warn != "" && (len(warnings) != 1 || !strings.Contains(warnings[0], tc.warn)) {
			t.Errorf("SelectMCP(%q) warnings = %q, want one naming %q", tc.selection, warnings, tc.warn)
		}
	}
}

func TestStoreWithoutMCPKeyLoads(t *testing.T) {
	path := filepath.Join(t.TempDir(), "providers.json")
	if err := os.WriteFile(path, []byte(`{"profiles":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	f, err := Store{Path: path}.Load()
	if err != nil || f.MCPServers != nil {
		t.Fatalf("Load() = %v, %v; want nil servers, no error", f.MCPServers, err)
	}
}
