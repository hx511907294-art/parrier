package agent

import (
	"context"
	"strings"
	"testing"
)

// spawn_agents starts the workers itself; calling one by name is for follow-ups.
func TestSpawnStartsWorkersAndNameCallFollowsUp(t *testing.T) {
	script := &routingProvider{queues: map[string][]scriptReply{
		"lead": {
			{tools: []scriptTool{{id: "spawn", name: "spawn_agents", args: `{"agents":[{"role":"recon","task":"map it"}]}`}}},
			waitWorkersReply(),
			{tools: []scriptTool{{id: "more", name: "recon", args: `{"request":"now check the login form"}`}}},
			waitWorkersReply(),
			{tools: []scriptTool{{id: "cov", name: "record_coverage", args: `{"surface":"GET /","risk_area":"auth","outcome":"no_issue_found","evidence":"checked"}`}}},
			finishReply(), finalReply(),
		},
		"worker": {
			{tools: []scriptTool{{id: "one", name: "agent_finish", args: `{"summary":"first pass done","success":true}`}}},
			{tools: []scriptTool{{id: "two", name: "agent_finish", args: `{"summary":"follow-up done","success":true}`}}},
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
		t.Fatalf("result=%+v\n%s", res, out.String())
	}
	for _, want := range []string{"first pass done", "follow-up done"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("no worker result %q:\n%s", want, out.String())
		}
	}
}
