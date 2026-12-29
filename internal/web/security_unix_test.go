//go:build unix

package web

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

// Opening a named pipe for reading waits for a writer that never comes.
func TestNamedPipeDoesNotHangTheTodos(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	todos := todoRun(t, b)
	if err := syscall.Mkfifo(filepath.Join(todos, "recon.json"), 0o644); err != nil {
		t.Fatal(err)
	}
	onlyLead(t, b, 1)
	if err := os.RemoveAll(todos); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(todos, 0o644); err != nil {
		t.Fatal(err)
	}
	onlyLead(t, b, 0)
}
