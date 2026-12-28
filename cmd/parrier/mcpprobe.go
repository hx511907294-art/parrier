package main

import (
	"context"
	"encoding/json"
	"flag"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"parrier/internal/config"
	"parrier/internal/launch"
	"parrier/internal/mcpbridge"
	"parrier/internal/sandbox"
)

// probeTransport is the test seam for mcpbridge.Options.Transport.
var probeTransport func(launch.MCPServer) (mcp.Transport, error)

// mcpProbe is "parrier mcp-probe": the dashboard's Test button. It reads one
// MCP server as JSON on stdin, connects it in a scratch sandbox that mounts
// no target, and prints {"tools":[...]} (the server's own tool names) or
// {"error":"..."}. It always exits 0 and removes the scratch folder; the
// dashboard, which names that folder with --scratch, removes it again in case
// the probe is killed.
func mcpProbe(args []string, stdin io.Reader, stdout io.Writer) int {
	fs := flag.NewFlagSet("mcp-probe", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	output := fs.String("output", "", "runs directory (default: PARRIER_RUNS_DIR or parrier_runs)")
	scratchFlag := fs.String("scratch", "", "scratch folder <runs>/.mcp-probe-<id> (default: a new one under --output)")
	reply := func(v any) int {
		_ = json.NewEncoder(stdout).Encode(v)
		return 0
	}
	fail := func(msg string) int { return reply(map[string]string{"error": msg}) }
	if fs.Parse(args) != nil {
		return fail("usage: parrier mcp-probe [--output <runs dir>] < server.json")
	}
	var srv launch.MCPServer
	if json.NewDecoder(stdin).Decode(&srv) != nil {
		return fail("the server settings are not valid JSON")
	}
	if err := srv.Validate(); err != nil {
		return fail(err.Error())
	}
	settings, err := config.Load(os.Getenv)
	if err != nil {
		return fail("config: " + err.Error())
	}
	runsDir := *output
	if runsDir == "" {
		runsDir = settings.OutputDir
	}
	if runsDir == "" {
		runsDir = "parrier_runs"
	}
	// <runs>/<dir>/workspace is the only workspace shape the Docker proxy
	// mounts; the dot keeps the dashboard from listing it as a run.
	scratch := filepath.Join(runsDir, ".mcp-probe-"+launch.RandomRunSuffix())
	if *scratchFlag != "" {
		scratch = filepath.Clean(*scratchFlag)
		runsDir = filepath.Dir(scratch)
	}
	id := strings.TrimPrefix(filepath.Base(scratch), ".")
	if !strings.HasPrefix(id, "mcp-probe-") {
		return fail("the scratch folder must be named .mcp-probe-<id>")
	}
	defer os.RemoveAll(scratch)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop() // a SIGTERM ends Connect, so the defers still clean up
	box, err := sandbox.New(sandbox.Config{
		Image: settings.SandboxImage, Workspace: filepath.Join(scratch, "workspace"), RunID: id,
		RunsDir: runsDir, HostRunsDir: settings.HostRunsDir, // no targets: a probe never sees one
		Limits: sandbox.Limits{
			CPUs: settings.SandboxCPUs, Memory: settings.SandboxMemory, PIDs: settings.SandboxPIDs,
			Network: settings.SandboxNetwork, CapAdd: settings.SandboxCapAdd,
		},
	})
	if err != nil {
		return fail("sandbox: " + err.Error())
	}
	mgr := mcpbridge.Connect(ctx, []launch.MCPServer{srv}, mcpbridge.Options{Stdio: box, Transport: probeTransport})
	defer mgr.Close()
	st := mgr.Statuses()[0]
	if st.Error != "" {
		return fail(st.Error)
	}
	if st.RemoteTools == nil {
		st.RemoteTools = []string{}
	}
	return reply(map[string][]string{"tools": st.RemoteTools})
}
