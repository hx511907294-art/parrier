package agent

import (
	"context"
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
)

// What the lead reads back from a worker is capped and names the findings the
// worker filed. The full report stays in the worker's saved history.
func TestWorkerReportIsCappedAndListsFindings(t *testing.T) {
	const tail = "TAIL-BEYOND-CAP"
	long := strings.Repeat("s", completionTextCap) + tail

	finishArgs, err := json.Marshal(map[string]any{"summary": long, "success": true})
	if err != nil {
		t.Fatal(err)
	}
	script := &routingProvider{queues: map[string][]scriptReply{
		"lead": {
			{tools: []scriptTool{{id: "spawn", name: "spawn_agents", args: `{"agents":[{"role":"recon","task":"map it"}]}`}}},
			{tools: []scriptTool{{id: "call", name: "recon", args: `{"request":"map it"}`}}},
			waitWorkersReply(),
			{tools: []scriptTool{{id: "cov", name: "record_coverage", args: `{"surface":"GET /","risk_area":"auth","outcome":"reported","evidence":"checked"}`}}},
			finishReply(),
			finalReply(),
		},
		"worker": {
			{tools: []scriptTool{{id: "wf", name: "record_finding", args: `{"title":"Verbose error page","severity":"low","description":"stack trace shown","evidence":"GET /x returns a trace","cvss_score":3.1,"remediation":"hide traces"}`}}},
			{tools: []scriptTool{{id: "wfin", name: "agent_finish", args: string(finishArgs)}}},
		},
	}}
	server := script.server(t)
	defer server.Close()

	var out strings.Builder
	res, err := RunHeadless(context.Background(), graphOptions(t, &out, server.URL, 0))
	if err != nil {
		t.Fatal(err)
	}
	if res.Reason != "finished_by_tool" {
		t.Fatalf("result=%+v", res)
	}

	var report string
	for _, req := range script.roleRequests("lead") {
		messages, _ := req.body["messages"].([]any)
		for _, m := range messages {
			msg, _ := m.(map[string]any)
			content, _ := msg["content"].(string)
			if rest, ok := strings.CutPrefix(content, "### recon\n"); ok && msg["role"] == "tool" {
				report = rest
			}
		}
	}
	var got WorkerCompletion
	if err := json.Unmarshal([]byte(report), &got); err != nil {
		t.Fatalf("lead got no worker completion: %v: %.300s", err, report)
	}
	if !slices.Equal(got.FindingIDs, []string{"vuln-0001"}) {
		t.Errorf("finding_ids = %v, want [vuln-0001]", got.FindingIDs)
	}
	if strings.Contains(got.Summary, tail) || !strings.Contains(got.Summary, "… [+") {
		t.Errorf("summary not capped: %d bytes", len(got.Summary))
	}

	history, err := os.ReadFile(AgentHistoryPath(res.RunDir+"/.state", "recon"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(history), tail) {
		t.Error("saved worker history lost the full report")
	}
}
