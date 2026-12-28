package sandbox

import (
	"context"
	"regexp"
	"slices"
	"strings"
	"testing"
)

func TestStdioCommandArgv(t *testing.T) {
	cfg := testConfig(t)
	cfg.Env = []string{"ADB_SERVER_SOCKET=x"}
	e, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	name := e.MCPContainerName("inv")
	if name != "parrier-run-1-mcp-inv" || !regexp.MustCompile(`^parrier-[A-Za-z0-9][A-Za-z0-9_.-]{0,126}$`).MatchString(name) {
		t.Fatalf("container name %q", name)
	}
	env := []string{"TOKEN=t"}
	cmd := e.StdioCommand(context.Background(), name, env, "npx", "-y", "pkg")
	if cmd.Args[0] != "docker" || cmd.Dir != e.workspace || cmd.Stdin != nil || cmd.Stdout != nil || cmd.Process != nil {
		t.Fatalf("command not an unstarted docker CLI in the workspace: %+v", cmd)
	}
	if !slices.Equal(env, []string{"TOKEN=t"}) {
		t.Fatalf("caller env mutated: %v", env)
	}
	joined := strings.Join(cmd.Args, " ")
	for _, want := range []string{
		"run --rm -i", "--name " + name, "--cap-drop ALL", "--security-opt no-new-privileges",
		"--tmpfs /tmp:rw,nosuid,size=512m", "-e TOKEN=t", "-e HOME=/tmp",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("args missing %q:\n%s", want, joined)
		}
	}
	for _, banned := range []string{"ADB_SERVER_SOCKET=x", "size=64m"} {
		if strings.Contains(joined, banned) {
			t.Errorf("args contain %q:\n%s", banned, joined)
		}
	}
	if want := " parrier-sandbox:test npx -y pkg"; !strings.HasSuffix(joined, want) {
		t.Errorf("args do not end with %q:\n%s", want, joined)
	}
}
