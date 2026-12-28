package launch

import (
	"slices"
	"strings"
	"testing"
)

func mcpEnv(env []string) []string {
	var out []string
	for _, e := range env {
		if strings.HasPrefix(e, "PARRIER_MCP=") {
			out = append(out, e)
		}
	}
	return out
}

func TestRunConfigMCPEnv(t *testing.T) {
	t.Setenv("PARRIER_MCP", "x") // a stray host value never reaches the run
	for _, c := range []struct {
		mcp  []string
		want []string
	}{
		{nil, nil},
		{[]string{}, []string{"PARRIER_MCP=none"}},
		{[]string{"a", "b"}, []string{"PARRIER_MCP=a,b"}},
	} {
		got := mcpEnv(NewSupervisor(RunConfig{Target: "https://t.test", MCP: c.mcp}).Env())
		if !slices.Equal(got, c.want) {
			t.Errorf("MCP %#v: env %v, want %v", c.mcp, got, c.want)
		}
	}
}
