package agent

import (
	"context"
	"io"
	"strings"
	"testing"
	"time"
)

// A seize that arrives while the lead is retrying a text-only reply must stop
// the run before the next model request, not after the retry budget is spent.
func TestSeizeInterruptsTextOnlyRetries(t *testing.T) {
	script := &providerScript{replies: []scriptReply{{content: "thinking", delay: 120 * time.Millisecond}}}
	server := script.server(t)
	defer server.Close()

	stdinReader, stdinWriter := io.Pipe()
	defer stdinWriter.Close()
	go func() {
		time.Sleep(30 * time.Millisecond)
		_, _ = stdinWriter.Write([]byte(`{"type":"seize","reason":"stop requested by test"}` + "\n"))
	}()

	var out strings.Builder
	opts := testOptions(t, &out, "https://example.com/")
	opts.Stdin = stdinReader
	opts.Settings.Model = "deepseek/deepseek-chat"
	opts.Settings.APIKey = "test-key"
	opts.Settings.APIKeySet = true
	opts.Settings.APIBase = server.URL
	opts.Settings.Timeout = 5 * time.Second

	res, err := RunHeadless(context.Background(), opts)
	if err != nil {
		t.Fatal(err)
	}
	if res.ExitCode != 3 || res.Reason != "seized" {
		t.Fatalf("result=%+v events=%s", res, out.String())
	}
	if got := script.requestCount(); got > 1 {
		// Zero is legitimate: on a slow (e.g. -race) machine the seize can land
		// before the first request. More than one means a retry ignored it.
		t.Fatalf("text-only retries ignored the seize: provider requests=%d, want at most 1", got)
	}
	if !strings.Contains(out.String(), `"type":"run_finished","status":"seized"`) {
		t.Fatalf("missing seized terminal event: %s", out.String())
	}
}

// writerFunc is an io.Writer from a function.
type writerFunc func([]byte) (int, error)

func (f writerFunc) Write(p []byte) (int, error) { return f(p) }

// A seize that arrives while the run waits for the operator's answer must end
// it: nobody has to answer the question first.
func TestSeizeEndsARunThatWaitsForADecision(t *testing.T) {
	script := &providerScript{replies: []scriptReply{{tools: []scriptTool{{id: "ask", name: "request_decision", args: `{"question":"go?","options":["yes","no"],"default":"no"}`}}}}}
	server := script.server(t)
	defer server.Close()

	stdinReader, stdinWriter := io.Pipe()
	defer stdinWriter.Close()
	var out strings.Builder
	opts := testOptions(t, &out, "https://example.com/")
	opts.Stdout = writerFunc(func(p []byte) (int, error) {
		if strings.Contains(string(p), `"type":"decision_requested"`) {
			go func() { _, _ = stdinWriter.Write([]byte(`{"type":"seize","reason":"stop"}` + "\n")) }()
		}
		return out.Write(p)
	})
	opts.Stdin = stdinReader
	opts.Env = func(k string) string {
		if k == "PARRIER_INTERACTIVE" {
			return "1"
		}
		return ""
	}
	opts.Settings.Model = "deepseek/deepseek-chat"
	opts.Settings.APIKey = "test-key"
	opts.Settings.APIKeySet = true
	opts.Settings.APIBase = server.URL
	opts.Settings.Timeout = 5 * time.Second

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	res, err := RunHeadless(ctx, opts)
	if err != nil {
		t.Fatal(err)
	}
	if ctx.Err() != nil || res.ExitCode != 3 || res.Reason != "seized" {
		t.Fatalf("result=%+v ctx=%v events=%s", res, ctx.Err(), out.String())
	}
}
