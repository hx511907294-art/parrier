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
	t.Setenv("PARRIER_API_KEY", "engine-only")
	t.Setenv("DOCKER_HOST", "tcp://proxy:2375")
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
		"--tmpfs /tmp:rw,nosuid,size=512m", "-e TOKEN ", "-e HOME=/tmp",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("args missing %q:\n%s", want, joined)
		}
	}
	for _, banned := range []string{"ADB_SERVER_SOCKET=x", "size=64m", "TOKEN=t"} {
		if strings.Contains(joined, banned) {
			t.Errorf("args contain %q:\n%s", banned, joined)
		}
	}
	// Secrets go through the CLI's env, which ps does not show; the engine's
	// own keys stay out of it.
	if !slices.Contains(cmd.Env, "TOKEN=t") || !slices.Contains(cmd.Env, "DOCKER_HOST=tcp://proxy:2375") {
		t.Errorf("cmd.Env lacks TOKEN or DOCKER_HOST: %v", cmd.Env)
	}
	for _, kv := range cmd.Env {
		if strings.HasPrefix(kv, "PARRIER_API_KEY=") || strings.HasPrefix(kv, "HOME=/tmp") {
			t.Errorf("cmd.Env has %q", kv)
		}
	}
	if want := " parrier-sandbox:test npx -y pkg"; !strings.HasSuffix(joined, want) {
		t.Errorf("args do not end with %q:\n%s", want, joined)
	}
}

// Two long run IDs that share a 32-char prefix must not share an MCP
// container: the second run's cleanup would stop the first run's server.
func TestMCPContainerNameLongRunIDs(t *testing.T) {
	valid := regexp.MustCompile(`^parrier-[A-Za-z0-9][A-Za-z0-9_.-]{0,126}$`)
	prefix := "pentest-" + strings.Repeat("verylongtargetname", 3)
	a := (&Executor{runID: prefix + "-a1b2c3"}).MCPContainerName("inv")
	b := (&Executor{runID: prefix + "-d4e5f6"}).MCPContainerName("inv")
	if a == b {
		t.Fatalf("both runs got %q", a)
	}
	for _, n := range []string{a, b} {
		if !valid.MatchString(n) {
			t.Fatalf("name %q outside the proxy's shape", n)
		}
	}
	if got := (&Executor{runID: prefix}).runSlug(); len(got) != 32 {
		t.Fatalf("truncated slug %q is %d chars, want 32", got, len(got))
	}
	// Short IDs, the web probe's included, are unchanged.
	for _, id := range []string{"run-1", "mcp-probe-a1b2c3"} {
		if got := (&Executor{runID: id}).MCPContainerName("inv"); got != "parrier-"+id+"-mcp-inv" {
			t.Fatalf("%s -> %q", id, got)
		}
	}
}
