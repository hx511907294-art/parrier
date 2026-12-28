package main

import (
	"bytes"
	"os"
	"strings"
	"testing"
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
