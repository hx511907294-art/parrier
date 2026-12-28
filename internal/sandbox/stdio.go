package sandbox

import (
	"context"
	"os/exec"
	"slices"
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
func (e *Executor) StdioCommand(ctx context.Context, name string, env []string, program string, args ...string) *exec.Cmd {
	a := e.baseArgs(name, "512m", append(slices.Clone(env), "HOME=/tmp"))
	a = append(append(a, e.image, program), args...)
	cmd := exec.CommandContext(ctx, "docker", a...)
	cmd.Dir = e.workspace
	return cmd
}
