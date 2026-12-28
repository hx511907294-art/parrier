package agent

import (
	"context"
	"strings"
	"testing"

	"parrier/internal/launch"
	"parrier/internal/mcpbridge"
)

// A denied call still counts: it was the operator's choice, not the agent
// ignoring the server.
func TestCountedCountsDeniedCalls(t *testing.T) {
	var calls int32
	srv := launch.MCPServer{Name: "inv", Description: "Asset inventory.", Transport: "http", URL: "https://inv.invalid/mcp"}
	m := mcpbridge.Connect(context.Background(), []launch.MCPServer{srv}, mcpbridge.Options{Transport: mcpInventory(t, &calls)})
	defer m.Close()
	matrix, err := NewPolicyMatrix(`{"mode":"manual"}`)
	if err != nil {
		t.Fatal(err)
	}
	tl := m.Tools()[0]
	at := NewApprovalTool(tl, matrix, "lead").(*ApprovalTool)
	at.store.remember(mcpTestTool, ApprovalDecision{Approved: false, Scope: "session", Reason: "no"})
	out, err := m.Counted(at).InvokableRun(context.Background(), `{}`)
	if err != nil || !strings.HasPrefix(out, "DENIED") {
		t.Fatalf("out=%q err=%v", out, err)
	}
	if u := m.Usage(); u[0].Calls != 1 || calls != 0 {
		t.Fatalf("usage=%+v server calls=%d", u, calls)
	}
}

func mcpHarness(t *testing.T, u ...mcpbridge.Usage) *lifecycleHarness {
	t.Helper()
	h := newHarness(t, "")
	h.lc.mcpUsage = func() []mcpbridge.Usage { return u }
	if _, err := h.lc.RecordCoverage("lead", recordCoverageArgs{Surface: "GET /", RiskArea: "smoke", Outcome: "no_issue_found", Evidence: "checked"}); err != nil {
		t.Fatal(err)
	}
	return h
}

func TestFinishRefusedWhileMCPUnused(t *testing.T) {
	h := mcpHarness(t, mcpbridge.Usage{Name: "inv", Description: "Asset inventory.", Available: true})
	for i := 0; i < 2; i++ { // insisting never forces it
		_, err := h.lc.Finish(finishArgs())
		if err == nil {
			t.Fatalf("finish %d allowed with an unused server", i+1)
		}
		for _, want := range []string{"inv", "Asset inventory.", "Finishing only succeeds once every available MCP server has been called"} {
			if !strings.Contains(err.Error(), want) {
				t.Fatalf("refusal lacks %q: %v", want, err)
			}
		}
	}
	if h.lc.Finished() {
		t.Fatal("refused finish marked the scan finished")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	var said bool
	for _, e := range h.events {
		if e.Type == "agent_message" {
			if strings.Contains(e.Text, "finish_scan") {
				t.Fatalf("refusal names finish_scan, wrong for task_done: %q", e.Text)
			}
			said = said || strings.HasPrefix(e.Text, "finish refused: MCP server(s) never called: inv")
		}
	}
	if !said {
		t.Fatalf("no neutral refusal message in %+v", h.events)
	}
}

func TestFinishAllowedWhenMCPUsedOrUnavailable(t *testing.T) {
	for _, u := range []mcpbridge.Usage{
		{Name: "inv", Description: "d", Calls: 1, Available: true},
		{Name: "inv", Description: "d", Calls: 0, Available: false},
	} {
		h := mcpHarness(t, u)
		if _, err := h.lc.Finish(finishArgs()); err != nil {
			t.Fatalf("usage %+v: %v", u, err)
		}
	}
}

func TestStateBlockMCPLines(t *testing.T) {
	h := mcpHarness(t,
		mcpbridge.Usage{Name: "a", Calls: 2, Available: true},
		mcpbridge.Usage{Name: "b", Available: true},
		mcpbridge.Usage{Name: "c", Exited: true},
		mcpbridge.Usage{Name: "d"},
	)
	block := h.lc.StateBlock()
	for _, want := range []string{"mcp a: 2 call(s)\n", "mcp b: UNUSED\n", "mcp c: exited\n", "mcp d: unavailable\n"} {
		if !strings.Contains(block, want) {
			t.Errorf("missing %q in:\n%s", want, block)
		}
	}
}

func TestMCPNudgeTurn3(t *testing.T) {
	usage := []mcpbridge.Usage{{Name: "a", Calls: 1, Available: true}, {Name: "b", Available: true}}
	var notified []string
	n := newMCPNudger(func() []mcpbridge.Usage { return usage }, func(s string) { notified = append(notified, s) })
	if got := n.next(2, 50); len(got) != 0 {
		t.Fatalf("turn 2: %q", got)
	}
	got := n.next(3, 50)
	if len(got) != 1 || !strings.Contains(got[0], "b") || len(notified) != 1 {
		t.Fatalf("turn 3: %q notified %q", got, notified)
	}
	if got := n.next(4, 50); len(got) != 0 {
		t.Fatalf("turn 4: %q", got)
	}

	used := []mcpbridge.Usage{{Name: "a", Calls: 1, Available: true}, {Name: "c", Available: false}}
	n = newMCPNudger(func() []mcpbridge.Usage { return used }, nil)
	for turn := 1; turn < 10; turn++ {
		if got := n.next(turn, 50); len(got) != 0 {
			t.Fatalf("all used, turn %d: %q", turn, got)
		}
	}
}

func TestLeadPromptMandatory(t *testing.T) {
	got := mcpPromptSection([]launch.MCPServer{{Name: "inv", Description: "Asset\n  inventory."}}, []mcpbridge.Status{{Name: "inv", Tools: []string{"mcp_inv__lookup_host"}}})
	for _, want := range []string{"## Connected MCP servers (mandatory)", "finish_scan is refused until every available server has been called", "- inv (tools: mcp_inv__lookup_host): Asset inventory.\n"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in:\n%s", want, got)
		}
	}
}

func TestWorkerPromptListsMCP(t *testing.T) {
	section := mcpWorkerSection(
		[]mcpbridge.Usage{{Name: "inv", Description: "Asset\ninventory.", Available: true}, {Name: "tix", Description: "Tickets.", Available: true}},
		map[string][]string{"inv": {"mcp_inv__lookup_host"}, "tix": {"mcp_tix__find"}},
	)
	got := workerPrompt("https://example.com/", "", AgentSpec{Role: "recon", Task: "map it"}, "", "", "", section)
	for _, want := range []string{"Asset inventory.", "Tickets.", "mcp_inv__lookup_host", "mcp_tix__find", "Use these where they apply to your task."} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in:\n%s", want, got)
		}
	}
	if s := mcpWorkerSection(nil, nil); s != "" {
		t.Fatalf("no servers: %q", s)
	}
}

// task_done ends a stop-when-done run, so it is gated like finish_scan.
func TestTaskDoneRefusedWhileMCPUnused(t *testing.T) {
	cases := []struct {
		u    mcpbridge.Usage
		want bool // allowed
	}{
		{mcpbridge.Usage{Name: "inv", Description: "Asset inventory.", Available: true}, false},
		{mcpbridge.Usage{Name: "inv", Description: "Asset inventory.", Calls: 1, Available: true}, true},
		{mcpbridge.Usage{Name: "inv", Description: "Asset inventory.", Available: false}, true},
	}
	for _, c := range cases {
		h := mcpHarness(t, c.u)
		h.lc.SetStopWhenDone(true)
		if _, err := h.lc.RecordFinding("lead", recordFindingArgs{Title: "Admin takeover", Severity: "critical", Evidence: "FLAG{abc}"}); err != nil {
			t.Fatal(err)
		}
		if c.want {
			if _, err := h.lc.TaskDone("vuln-0001", "got the flag"); err != nil {
				t.Fatalf("usage %+v: %v", c.u, err)
			}
			continue
		}
		for i := 0; i < 2; i++ {
			_, err := h.lc.TaskDone("vuln-0001", "got the flag")
			if err == nil || !strings.Contains(err.Error(), "inv — Asset inventory.") || !strings.Contains(err.Error(), "Finishing only succeeds once every available MCP server has been called") {
				t.Fatalf("task_done %d: %v", i+1, err)
			}
		}
		if h.lc.Finished() || h.lastEvent("task_done") != nil {
			t.Fatal("refused task_done finished the run")
		}
	}
}
