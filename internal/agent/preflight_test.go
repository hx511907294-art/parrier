package agent

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"parrier/internal/sandbox"
)

// TestMain: engine tests drive fake models and need no Docker daemon. The run
// preflight is the one place a run contacts the daemon, so tests skip it. The
// preflight itself is covered in the sandbox package.
func TestMain(m *testing.M) {
	preflightSandbox = func(context.Context, *sandbox.Executor) error { return nil }
	// Runs must not probe the real daemon for the SecLists image.
	wordlistImagePresent = func() bool { return false }
	// The provider throttle is read once, at first use, and admits one in-flight
	// request by default. A background worker blocked inside a model call would
	// then hold the only slot and stall the lead, so the test binary gets room
	// for the lead and two workers to call the provider at once.
	os.Setenv("PARRIER_PROVIDER_CONCURRENCY", "8")
	// Runs load MCP servers from the provider store: never the operator's.
	os.Setenv("PARRIER_PROVIDERS_PATH", filepath.Join(os.TempDir(), "parrier-agent-test-none", "providers.json"))
	os.Exit(m.Run())
}
