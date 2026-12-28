package agent

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"

	"parrier/internal/events"
	"parrier/internal/report"
)

const testInstruction = "Only test /admin and never touch /billing."

// systemPromptOf is the first system message the role was sent.
func (p *routingProvider) systemPromptOf(role string) string {
	for _, req := range p.roleRequests(role) {
		messages, _ := req.body["messages"].([]any)
		for _, m := range messages {
			if msg, _ := m.(map[string]any); msg["role"] == "system" {
				content, _ := msg["content"].(string)
				return content
			}
		}
	}
	return ""
}

func TestInstructionReachesEveryAgent(t *testing.T) {
	script := &routingProvider{queues: map[string][]scriptReply{
		"lead": {
			{tools: []scriptTool{{id: "spawn", name: "spawn_agents", args: `{"agents":[{"role":"exploit","task":"test the login form"}]}`}}},
			waitWorkersReply(),
			coverageReply(), findingReply(), impactReply(),
			{tools: []scriptTool{{id: "review", name: "review_scan", args: `{}`}}},
			finishReply(), finalReply(),
		},
		"worker":   {{tools: []scriptTool{{id: "wfin", name: "agent_finish", args: `{"summary":"done","success":true}`}}}},
		"reviewer": {{tools: []scriptTool{{id: "submit", name: "submit_review", args: `{"verdict":"pass","summary":"ok","issues":[],"confidence":"high"}`}}}},
	}}
	server := script.server(t)
	defer server.Close()
	var out strings.Builder
	opts := graphOptions(t, &out, server.URL, 0)
	opts.Settings.MaxTurns = 20
	opts.Settings.StateBlock = true
	opts.Instruction = testInstruction
	res, err := RunHeadless(context.Background(), opts)
	if err != nil {
		t.Fatal(err)
	}
	if res.Reason != "finished_by_tool" {
		t.Fatalf("result=%+v\n%s", res, out.String())
	}
	for _, role := range []string{"worker", "reviewer"} {
		if !strings.Contains(script.systemPromptOf(role), testInstruction) {
			t.Errorf("the %s was never told the operator's instruction", role)
		}
	}
	if !strings.Contains(script.roleJSON("lead"), `[RUN STATE]\nRUN STATE\noperator instruction: `+testInstruction) {
		t.Error("the lead's run state does not pin the operator's instruction")
	}
	record, err := report.ReadRunRecord(res.RunDir)
	if err != nil {
		t.Fatal(err)
	}
	if record.UserInstruction != testInstruction {
		t.Errorf("run.json user_instruction = %q", record.UserInstruction)
	}
}

func TestResumeKeepsInstructionAndCoverageProfile(t *testing.T) {
	text := scriptReply{content: "thinking"}
	script := &routingProvider{queues: map[string][]scriptReply{
		"lead": {coverageReply(), text, text, text, text},
	}}
	server := script.server(t)
	defer server.Close()
	var out strings.Builder
	opts := graphOptions(t, &out, server.URL, 0)
	opts.Settings.MaxTurns = 20
	opts.Settings.StateBlock = true
	opts.Settings.CoverageProfile = "api-default"
	opts.Instruction = testInstruction
	first, err := RunHeadless(context.Background(), opts)
	if err != nil {
		t.Fatal(err)
	}
	if first.Reason != "text_only_stop" {
		t.Fatalf("first run=%+v", first)
	}
	state, err := loadResumeState(first.RunDir)
	if err != nil {
		t.Fatal(err)
	}
	if state.CoverageProfile != "api-default" {
		t.Errorf("resume.json lost the coverage profile: %q", state.CoverageProfile)
	}

	before := script.countRole("lead")
	script.resetQueues(map[string][]scriptReply{"lead": {text, text, text, text}})
	opts.ResumeDir, opts.Target, opts.Instruction = first.RunDir, "", ""
	opts.Settings.CoverageProfile = "light"
	if _, err := RunHeadless(context.Background(), opts); err != nil {
		t.Fatal(err)
	}
	resumed := script.roleRequests("lead")[before:]
	if len(resumed) == 0 {
		t.Fatal("the resumed run made no request")
	}
	body := fmt.Sprint(resumed[0].body["messages"])
	for _, want := range []string{"operator instruction: " + testInstruction, "coverage profile: api-default"} {
		if !strings.Contains(body, want) {
			t.Errorf("the resumed lead is missing %q:\n%s", want, body)
		}
	}
}

func TestRunInstruction(t *testing.T) {
	for _, c := range []struct{ saved, given, want string }{
		{"", "", ""},
		{"", "new", "new"},
		{"old", "", "old"},
		{"old", "old", "old"}, // the dashboard resends what the run started with
		{"old", "new", "new\n\nEarlier instruction (still applies where the newer one does not conflict): old"},
	} {
		if got := runInstruction(c.saved, c.given); got != c.want {
			t.Errorf("runInstruction(%q, %q) = %q, want %q", c.saved, c.given, got, c.want)
		}
	}
}

func TestLongInstructionIsCutForWorkers(t *testing.T) {
	block := instructionBlock(strings.Repeat("é", agentInstructionMax+5))
	if !strings.Contains(block, "5 more characters") || !strings.Contains(block, strings.Repeat("é", agentInstructionMax)) {
		t.Fatalf("the cut is wrong or silent: …%s", block[len(block)-200:])
	}
	if instructionBlock("") != "" {
		t.Fatal("no instruction must add nothing to the prompt")
	}
}

// The engine must never speak as the operator.
func TestEngineRemindersAreNotOperatorText(t *testing.T) {
	ctrl := events.NewController(events.ControllerHooks{})
	ctrl.QueueInstruction("focus on auth")
	model := &fakeModel{replies: []*schema.Message{
		schema.AssistantMessage("just text", nil),
		schema.AssistantMessage("", []schema.ToolCall{{ID: "1", Function: schema.FunctionCall{Name: "x", Arguments: "{}"}}}),
	}}
	gate := newGateModel(model, ctrl, nil)
	gate.nudge = func(int, int) []string { return []string{"call finish_scan soon"} }
	if _, err := gate.Generate(context.Background(), []*schema.Message{schema.SystemMessage("s")}); err != nil {
		t.Fatal(err)
	}
	var operator, engine string
	for _, m := range model.inputs[len(model.inputs)-1] {
		switch {
		case strings.HasPrefix(m.Content, "[USER INSTRUCTION]"):
			operator += m.Content
		case strings.HasPrefix(m.Content, "[ENGINE NOTE]"):
			engine += m.Content
		}
	}
	if !strings.Contains(operator, "focus on auth") || strings.Contains(operator, "finish_scan") {
		t.Errorf("operator text = %q", operator)
	}
	for _, want := range []string{"call finish_scan soon", "previous reply used no tools"} {
		if !strings.Contains(engine, want) {
			t.Errorf("engine text %q is missing %q", engine, want)
		}
	}
}

func TestObjectiveNeedsAConfirmedFinding(t *testing.T) {
	h := newHarness(t, `FLAG\{[^}]+\}`)
	h.lc.SetObjectiveStop(true)
	flag := recordFindingArgs{Title: "Maybe a flag", Severity: "low", Evidence: "FLAG{abc}"}
	unmet := func(when string) {
		t.Helper()
		if h.lc.Finished() || h.lastEvent("objective_met") != nil {
			t.Fatalf("%s satisfied the objective", when)
		}
		if !strings.Contains(h.lc.StateBlock(), `: unmet`) {
			t.Fatalf("%s: run state does not say unmet:\n%s", when, h.lc.StateBlock())
		}
		if _, err := h.lc.Finish(finishArgs()); err == nil || !strings.Contains(err.Error(), "objective not met") {
			t.Fatalf("%s got past the objective gate: %v", when, err)
		}
	}
	if _, err := h.lc.RecordCoverage("lead", recordCoverageArgs{Surface: "GET /", RiskArea: "x", Outcome: "no_issue_found", Evidence: "checked"}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.lc.RecordLead("exploit", flag); err != nil {
		t.Fatal(err)
	}
	unmet("an open lead")
	if _, err := h.lc.DropLead("lead", "vuln-0001", "it was a decoy"); err != nil {
		t.Fatal(err)
	}
	unmet("a rejected lead")

	flag.Title = "The real flag"
	if _, err := h.lc.RecordLead("exploit", flag); err != nil {
		t.Fatal(err)
	}
	unmet("a second open lead")
	if _, err := h.lc.ConfirmFinding("lead", confirmFindingArgs{ID: "vuln-0002", Evidence: "read it twice"}); err != nil {
		t.Fatal(err)
	}
	if met := h.lastEvent("objective_met"); met == nil || met.FindingID != "vuln-0002" {
		t.Fatalf("confirming the lead did not satisfy the objective: %+v", met)
	}
	if !h.lc.Finished() {
		t.Fatal("stop-on-objective did not end the run on confirmation")
	}
}

func TestConvergenceNudgeWaitsForOpenWork(t *testing.T) {
	open := 1
	n := newDiminishingReturnsNudger(2, false, func() int { return 1 }, func() int { return open }, nil)
	n.RecordWorkerDone("exploit") // files the finding
	for _, role := range []string{"recon", "validate", "report", "cleanup"} {
		n.RecordWorkerDone(role)
	}
	n.RecordWorkerDone("exploit")
	open = 0
	if got := n.next(1, 100); len(got) != 0 {
		t.Fatalf("workers that do not hunt counted as dry: %v", got)
	}
	n.RecordWorkerDone("exploit")
	open = 1
	if got := n.next(2, 100); len(got) != 0 {
		t.Fatalf("told the lead to finish with work still open: %v", got)
	}
	open = 0
	if got := n.next(3, 100); len(got) != 1 {
		t.Fatalf("no nudge once the open work was closed: %v", got)
	}
}

func TestOpenWorkCountsFollowUpsAndLeads(t *testing.T) {
	h := newHarness(t, "")
	if _, err := h.lc.RecordCoverage("lead", recordCoverageArgs{Surface: "GET /a", RiskArea: "x", Outcome: "needs_follow_up", Evidence: "not tried"}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.lc.RecordCoverage("lead", recordCoverageArgs{Surface: "GET /b", RiskArea: "x", Outcome: "no_issue_found", Evidence: "tried"}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.lc.RecordLead("exploit", recordFindingArgs{Title: "maybe", Severity: "low"}); err != nil {
		t.Fatal(err)
	}
	if got := h.lc.OpenWork(); got != 2 {
		t.Fatalf("open work = %d, want 2", got)
	}
}

// What the lead must act on survives the size limit however much else there is.
func TestRunStateKeepsWhatMattersWhenLong(t *testing.T) {
	h := newHarness(t, "")
	h.lc.SetInstruction(testInstruction)
	h.lc.SetRequireReview(true)
	for i := range 20 {
		if _, err := h.lc.RecordCoverage("lead", recordCoverageArgs{
			Surface: fmt.Sprintf("GET /%02d/%s", i, strings.Repeat("s", 90)), RiskArea: strings.Repeat("r", 50),
			Outcome: "needs_follow_up", Evidence: "not tried",
		}); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 100 {
		if _, err := h.lc.RecordLead("exploit", recordFindingArgs{Title: fmt.Sprintf("lead %d", i), Severity: "low"}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := h.lc.RecordFinding("exploit", recordFindingArgs{Title: "IDOR", Severity: "high", Evidence: "e"}); err != nil {
		t.Fatal(err)
	}
	block := h.lc.StateBlock()
	if n := len([]rune(block)); n > 2500 {
		t.Fatalf("run state is %d characters", n)
	}
	for _, want := range []string{testInstruction, "open leads", "vuln-0001", "unproven impact", "vuln-0101", "review required: PENDING", "open needs_follow_up"} {
		if !strings.Contains(block, want) {
			t.Errorf("run state lost %q:\n%s", want, block)
		}
	}
}

// A note is not a surface: it has no vulnerability classes to test.
func TestCoverageProfileIgnoresOpenItemNotes(t *testing.T) {
	h := newHarness(t, "")
	h.lc.SetCoverageProfile("web-default")
	if err := h.lc.RecordOpenItems("recon", "recon", []string{"could not log in as a second user"}); err != nil {
		t.Fatal(err)
	}
	if err := h.lc.RecordOpenItems("reviewer", "reviewer", []string{"chain A -> B not attempted"}); err != nil {
		t.Fatal(err)
	}
	if gaps := h.lc.profileGapsLocked(); len(gaps) != 0 {
		t.Fatalf("notes demand class rows: %v", gaps)
	}
	if _, err := h.lc.RecordCoverage("lead", recordCoverageArgs{Surface: "GET /real", RiskArea: "x", Outcome: "no_issue_found", Evidence: "tried"}); err != nil {
		t.Fatal(err)
	}
	if gaps := h.lc.profileGapsLocked(); len(gaps) != len(webDefaultClasses) {
		t.Fatalf("a real surface must still be gated: %v", gaps)
	}
}
