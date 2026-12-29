package web

import (
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"parrier/internal/report"
)

// readSetupCode is what the operator does with the terminal.
func readSetupCode(t *testing.T, stateDir string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(stateDir, "setup-code"))
	if err != nil {
		t.Fatalf("no setup code: %v", err)
	}
	return strings.TrimSpace(string(raw))
}

// A forged or proxy-rewritten Host looks local, so it must not be enough.
func TestSetupNeedsTheCodeFromTheTerminal(t *testing.T) {
	b := newBench(t, 1)
	remote := func(r *http.Request) { r.RemoteAddr, r.Host = "203.0.113.5:1", "localhost" }
	for _, code := range []string{"", "WRONG"} {
		if w := b.do("POST", "/api/setup", map[string]string{"password": testPassword, "code": code}, remote); w.Code != http.StatusForbidden {
			t.Fatalf("setup with code %q = %d %s", code, w.Code, w.Body)
		}
	}
	code := readSetupCode(t, b.state)
	if w := b.do("POST", "/api/setup", map[string]string{"password": testPassword, "code": " " + strings.ToLower(code) + "\n"}); w.Code != http.StatusOK {
		t.Fatalf("setup with the code = %d %s", w.Code, w.Body)
	}
	// After a reset the old code is worthless.
	if err := b.s.auth.reset(); err != nil {
		t.Fatal(err)
	}
	if w := b.do("POST", "/api/setup", map[string]string{"password": testPassword, "code": code}); w.Code != http.StatusForbidden {
		t.Errorf("setup with a used code = %d", w.Code)
	}
	if readSetupCode(t, b.state) == code {
		t.Error("the code was not replaced")
	}
}

func from(addr string) func(*http.Request) {
	return func(r *http.Request) { r.RemoteAddr = addr + ":1" }
}

func (b *bench) guess(password string, edit ...func(*http.Request)) int {
	return b.do("POST", "/api/login", map[string]string{"password": password}, edit...).Code
}

func TestParallelGuessesShareOneLimit(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	b.cookies = nil
	var wg sync.WaitGroup
	codes := make([]int, 30)
	for i := range codes {
		wg.Go(func() { codes[i] = b.guess("wrong password "+strconv.Itoa(i), from("203.0.113.5")) })
	}
	wg.Wait()
	checked := 0
	for _, c := range codes {
		if c != http.StatusTooManyRequests {
			checked++
		}
	}
	if checked != failPerClient {
		t.Errorf("%d parallel guesses were checked, want %d", checked, failPerClient)
	}
	if c := b.guess(testPassword, from("203.0.113.5")); c != http.StatusTooManyRequests {
		t.Errorf("a guess after the limit = %d", c)
	}
	for range failPerClient + 1 { // a right password is no failure
		if c := b.guess(testPassword, from("203.0.113.6")); c != http.StatusOK {
			t.Fatalf("a right password = %d", c)
		}
	}
}

func TestKnownBrowserIsNotLockedOutByOthers(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	known := b.cookies
	b.ok("POST", "/api/logout", map[string]string{}, nil)
	flood := func() {
		b.s.auth.mu.Lock()
		defer b.s.auth.mu.Unlock()
		for i := range failTotal {
			b.s.auth.fails["198.51.100."+strconv.Itoa(i)] = []time.Time{time.Now()}
		}
	}
	flood()
	b.cookies = nil
	if c := b.guess(testPassword, from("203.0.113.5")); c != http.StatusTooManyRequests {
		t.Fatalf("an unknown browser during a flood = %d", c)
	}
	b.cookies = []*http.Cookie{{Name: "parrier_device", Value: "MADEUP.0000"}}
	if c := b.guess(testPassword, from("203.0.113.5")); c != http.StatusTooManyRequests {
		t.Errorf("a forged device cookie = %d", c)
	}
	b.cookies = known
	if c := b.guess(testPassword, from("203.0.113.5")); c != http.StatusOK {
		t.Fatalf("a known browser during a flood = %d", c)
	}
	// The cookie is no licence to guess.
	for range failPerClient {
		if c := b.guess("wrong password", from("203.0.113.5")); c != http.StatusUnauthorized {
			t.Fatalf("a known browser's wrong guess = %d", c)
		}
	}
	if c := b.guess(testPassword, from("203.0.113.77")); c != http.StatusTooManyRequests {
		t.Errorf("a known browser over its own limit = %d", c)
	}
	// A new password forgets the known browsers.
	if err := b.s.auth.setPassword("another long password"); err != nil {
		t.Fatal(err)
	}
	if c := b.guess("another long password", from("203.0.113.5")); c != http.StatusTooManyRequests {
		t.Errorf("a browser known under the old password = %d", c)
	}
}

// todoRun is a run whose sandbox owns the workspace. It returns the to-do folder.
func todoRun(t *testing.T, b *bench) string {
	t.Helper()
	dir := filepath.Join(b.runs, "r1")
	todos := filepath.Join(dir, "workspace", ".todos")
	if err := os.MkdirAll(todos, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := report.WriteRunRecord(dir, report.NewRunRecord("id", "r1", nil, "quick", "", true, time.Now())); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(todos, "lead.json"), []byte(`[{"content":"plan"}]`), 0o644); err != nil {
		t.Fatal(err)
	}
	b.s.runs.tick()
	return todos
}

// onlyLead fails unless the to-dos answer in time with the lead's list alone.
func onlyLead(t *testing.T, b *bench, want int) {
	t.Helper()
	done := make(chan string, 1)
	go func() { done <- b.do("GET", "/api/runs/r1/todos", nil).Body.String() }()
	select {
	case body := <-done:
		if n := strings.Count(body, `"agent"`); n != want {
			t.Errorf("%d lists, want %d: %.200s", n, want, body)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("reading the to-dos hangs")
	}
}

func TestHugeTodoFileIsSkipped(t *testing.T) {
	b := newBench(t, 1)
	b.signIn()
	todos := todoRun(t, b)
	huge := `[{"content":"` + strings.Repeat("a", 2<<20) + `"}]`
	if err := os.WriteFile(filepath.Join(todos, "recon.json"), []byte(huge), 0o644); err != nil {
		t.Fatal(err)
	}
	onlyLead(t, b, 1)
}
