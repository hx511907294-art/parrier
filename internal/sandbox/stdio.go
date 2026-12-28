package sandbox

import (
	"context"
	"os"
	"os/exec"
	"strings"
)

// MCPContainerName is parrier-<run>-mcp-<server>, inside the proxy's allowed
// name shape.
func (e *Executor) MCPContainerName(server string) string {
	return "parrier-" + e.runSlug() + "-mcp-" + server
}

// StdioCommand returns an unstarted "docker run -i" for a long-lived program
// spoken to over stdin/stdout, in the same hardened container shape as Exec.
// The container gets only env (not the run's sandbox env) and a larger /tmp,
// its HOME, for package downloads. The caller attaches the pipes and starts it,
// and removes the container with StopSession(name): canceling ctx only kills
// the docker CLI.
//
// env values are secrets: the argv (which ps shows to every host user) carries
// only "-e KEY", and the values reach the docker CLI through cmd.Env, a
// minimal environment that holds none of the engine's own keys.
func (e *Executor) StdioCommand(ctx context.Context, name string, env []string, program string, args ...string) *exec.Cmd {
	cliEnv := cliBaseEnv(os.Environ())
	var argvEnv []string
	for _, kv := range env {
		k, _, _ := strings.Cut(kv, "=")
		if cliKey(k) {
			// ponytail: a key the CLI itself needs (PATH, DOCKER_*) stays on argv
			// as K=V, so it reaches the container without redirecting the CLI.
			argvEnv = append(argvEnv, kv)
			continue
		}
		argvEnv = append(argvEnv, k)
		cliEnv = append(cliEnv, kv)
	}
	a := e.baseArgs(name, "512m", append(argvEnv, "HOME=/tmp"))
	a = append(append(a, e.image, program), args...)
	cmd := exec.CommandContext(ctx, "docker", a...)
	cmd.Dir = e.workspace
	cmd.Env = cliEnv
	return cmd
}

// cliKey reports whether the docker CLI needs this variable from the engine.
func cliKey(k string) bool {
	switch strings.ToUpper(k) {
	case "PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "TEMP", "TMP":
		return true
	}
	return strings.HasPrefix(strings.ToUpper(k), "DOCKER_")
}

// cliBaseEnv keeps from environ only what the docker CLI needs to run and find
// its daemon and config.
func cliBaseEnv(environ []string) []string {
	var out []string
	for _, kv := range environ {
		if k, _, _ := strings.Cut(kv, "="); cliKey(k) {
			out = append(out, kv)
		}
	}
	return out
}
