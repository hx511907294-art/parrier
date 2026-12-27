package agent

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"
)

// forbidExec makes every exec_command FORBIDDEN by operator policy, so the
// refusal path runs with a command that is harmless if it ever got through.
func forbidExec(opts Options) Options {
	base := opts.Env
	opts.Env = func(k string) string {
		switch k {
		case "PARRIER_APPROVAL_POLICY":
			return `{"mode":"auto","tools":{"exec_command":"FORBIDDEN"}}`
		case "PARRIER_LEAD_PARTITION": // let the lead call exec_command itself
			return "0"
		}
		if base == nil {
			return ""
		}
		return base(k)
	}
	return opts
}

// A refused command is an answer the agent reads, never the end of it.
func TestForbiddenCommandDoesNotEndTheWorker(t *testing.T) {
	script := &routingProvider{queues: map[string][]scriptReply{
		"lead": {
			{tools: []scriptTool{{id: "spawn", name: "spawn_agents", args: `{"agents":[{"role":"recon","task":"map it"}]}`}}},
			{tools: []scriptTool{{id: "call", name: "recon", args: `{"request":"map it"}`}}},
			waitWorkersReply(),
			{tools: []scriptTool{{id: "cov", name: "record_coverage", args: `{"surface":"GET /","risk_area":"auth","outcome":"no_issue_found","evidence":"checked"}`}}},
			finishReply(), finalReply(),
		},
		"worker": {
			{tools: []scriptTool{{id: "x", name: "exec_command", args: `{"command":"echo hi"}`}}},
			{tools: []scriptTool{{id: "wfin", name: "agent_finish", args: `{"summary":"done","success":true}`}}},
		},
	}}
	server := script.server(t)
	defer server.Close()
	var out strings.Builder
	if _, err := RunHeadless(context.Background(), forbidExec(graphOptions(t, &out, server.URL, 0))); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "classified FORBIDDEN") {
		t.Fatalf("the command was never refused:\n%s", out.String())
	}
	if strings.Contains(out.String(), "worker recon failed") {
		t.Fatalf("the refused command ended the worker:\n%s", out.String())
	}
}

func TestForbiddenCommandDoesNotEndTheRun(t *testing.T) {
	lead := &providerScript{replies: []scriptReply{
		{tools: []scriptTool{{id: "x", name: "exec_command", args: `{"command":"echo hi"}`}}},
		coverageReply(), finishReply(), finalReply(),
	}}
	server := lead.server(t)
	defer server.Close()
	var out strings.Builder
	res, err := RunHeadless(context.Background(), forbidExec(pricedOptions(t, &out, server.URL, 0)))
	if err != nil {
		t.Fatal(err)
	}
	if res.Reason != "finished_by_tool" {
		t.Fatalf("result=%+v\n%s", res, out.String())
	}
}

// Classify only reads the string; nothing here is executed.
func TestDestructivePatternMatchesCommandsOnly(t *testing.T) {
	matrix, err := NewPolicyMatrix("")
	if err != nil {
		t.Fatal(err)
	}
	classify := func(command string) Risk {
		args, err := json.Marshal(map[string]string{"command": command})
		if err != nil {
			t.Fatal(err)
		}
		return matrix.Classify("exec_command", string(args))
	}
	for _, command := range []string{
		"reboot", "shutdown -h now", "sudo reboot", "sudo -u root halt", "/sbin/reboot",
		"ls; reboot", "make && shutdown now", "true || halt", "echo hi\nreboot",
		`sh -c "reboot"`, `bash -lc 'shutdown -h now'`, "systemctl reboot",
		"ssh root@host reboot", "echo $(reboot)", "nohup reboot &", "timeout 5 reboot",
		"{ reboot; }", "mkfs.ext4 disk.img", "sudo mkfs disk.img",
	} {
		if got := classify(command); got != RiskForbidden {
			t.Errorf("%q = %s, want FORBIDDEN", command, got)
		}
	}
	for _, command := range []string{
		"curl https://t.example/api/reboot", "grep -r shutdown ./app", "echo reboot",
		`curl "https://t.example/?a=1&halt=true"`, "./halt-check.sh", "man mkfs",
		"cat /etc/reboot.conf", "nmap --script reboot-check t.example",
	} {
		if got := classify(command); got == RiskForbidden {
			t.Errorf("%q = %s, want allowed", command, got)
		}
	}
}

// A steer to the lead is a plain user message; a worker's carries a prefix.
// Neither may be dropped when history is compacted.
func TestCompactionKeepsOperatorText(t *testing.T) {
	messages := []*schema.Message{
		schema.SystemMessage("sys"),
		schema.UserMessage("Begin the assessment"),
		schema.UserMessage("do not touch the /admin area"),
		schema.UserMessage("[USER INSTRUCTION] stay under 5 requests a second"),
		schema.AssistantMessage("chatter that can go", nil),
	}
	for range 40 {
		messages = append(messages,
			schema.AssistantMessage("", []schema.ToolCall{{ID: "c", Function: schema.FunctionCall{Name: "exec_command", Arguments: `{}`}}}),
			schema.ToolMessage(strings.Repeat("o", 500), "c"))
	}
	var got strings.Builder
	for _, m := range Compact(messages, 4000) {
		got.WriteString(m.Content + "\n")
	}
	if strings.Contains(got.String(), "chatter that can go") {
		t.Fatal("compaction never reached the dropping stage")
	}
	for _, want := range []string{"/admin", "5 requests a second"} {
		if !strings.Contains(got.String(), want) {
			t.Errorf("compaction dropped the operator's %q", want)
		}
	}
}

func TestWaitingForWorkersIsNotALoop(t *testing.T) {
	loop := &loopState{}
	for range loopRepeat {
		loop.observe("wait_for_workers", "{}")
	}
	if got := loop.take(); len(got) != 0 {
		t.Fatalf("waiting was flagged as a loop: %v", got)
	}
}
