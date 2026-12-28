package report

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// An engine in another container cannot be probed by pid: only its heartbeat
// says whether it lives. On the writer's own host the pid stays the authority.
func TestSweepUsesHeartbeatAcrossHosts(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "run")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeEventsFile(t, dir, "run_started") // paused: no further events
	if err := WriteEngineFile(dir, EngineFile{PID: 0x7fffffff, Created: "1", RunID: "run", Host: "engine"}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	check := func(name, host string, at time.Time, want LiveState) {
		t.Helper()
		if got := sweepLiveness(root, host, at)["run"]; got != want {
			t.Errorf("%s: state = %v, want %v", name, got, want)
		}
	}
	check("no heartbeat file", "dashboard", now, Zombie)

	stop := StartHeartbeat(dir)
	check("fresh", "dashboard", now, Live)
	check("stale", "dashboard", now.Add(time.Minute), Zombie)
	check("same host, dead pid", "engine", now, Zombie)

	stop()
	check("stopped", "dashboard", now, Zombie)
}
