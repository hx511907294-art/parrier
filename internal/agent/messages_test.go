package agent

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/cloudwego/eino/adk"
	"github.com/cloudwego/eino/schema"
)

// An interim report must wake a lead that is waiting while the worker runs.
func TestReportWakesWaitingLead(t *testing.T) {
	reg := NewWorkerRegistry(trivialFactory(t), 10, 4, 3)
	if _, err := reg.Spawn(context.Background(), []AgentSpec{{Role: RoleRecon, Task: "map it"}}, "lead", 1); err != nil {
		t.Fatal(err)
	}
	reg.mu.Lock()
	reg.inflight["recon"] = 1
	reg.mu.Unlock()
	report, err := newReportToLeadTool(reg, "recon")
	if err != nil {
		t.Fatal(err)
	}
	wait, err := NewWaitWorkersTool(reg, nil)
	if err != nil {
		t.Fatal(err)
	}
	got := make(chan string, 1)
	go func() {
		out, _ := wait.InvokableRun(context.Background(), `{}`)
		got <- out
	}()
	if _, err := report.InvokableRun(context.Background(), `{"message":"found /api/login"}`); err != nil {
		t.Fatal(err)
	}
	select {
	case out := <-got:
		for _, want := range []string{"### recon", "interim report", "found /api/login", "still running: recon"} {
			if !strings.Contains(out, want) {
				t.Errorf("wait output lacks %q: %s", want, out)
			}
		}
	case <-time.After(bgWaitTimeout):
		t.Fatal("wait_for_workers did not wake on a report")
	}
}

// A lead order reaches the worker under its own label, never as the operator.
func TestLeadOrderIsNotTheOperator(t *testing.T) {
	fake := &fakeModel{replies: []*schema.Message{schema.AssistantMessage("done", nil)}}
	w := singleTurnWorker(t, "recon", "recon", fake, nil, nil)
	w.Inbox().PushOrder("focus on /admin")
	drainWorker(w, &adk.AgentInput{Messages: []*schema.Message{schema.UserMessage("go")}})
	var seen string
	for _, m := range fake.inputs[0] {
		if strings.Contains(m.Content, "focus on /admin") {
			seen = m.Content
		}
	}
	if !strings.HasPrefix(seen, leadNote) || strings.Contains(seen, operatorNote) {
		t.Fatalf("order delivered as %q", seen)
	}
}

func TestSendToAgentNeedsARunningWorker(t *testing.T) {
	reg := NewWorkerRegistry(trivialFactory(t), 10, 4, 3)
	send, err := newSendToAgentTool(reg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := send.InvokableRun(context.Background(), `{"agent":"recon","message":"x"}`); err == nil {
		t.Fatal("an order to a worker that is not running must fail loudly")
	}
}
