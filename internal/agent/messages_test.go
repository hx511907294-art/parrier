package agent

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/cloudwego/eino/adk"
	"github.com/cloudwego/eino/schema"

	"parrier/internal/events"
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

// An operator message must end a wait even though no worker has finished.
func TestOperatorMessageWakesWaitingLead(t *testing.T) {
	reg := NewWorkerRegistry(trivialFactory(t), 10, 4, 3)
	if _, err := reg.Spawn(context.Background(), []AgentSpec{{Role: RoleRecon, Task: "map it"}}, "lead", 1); err != nil {
		t.Fatal(err)
	}
	reg.mu.Lock()
	reg.inflight["recon"] = 1
	reg.mu.Unlock()
	ctrl := events.NewController(events.ControllerHooks{})
	reg.SetLeadMail(func() bool { return ctrl.HasInstructionsFor("lead") })
	wait, err := NewWaitWorkersTool(reg, nil)
	if err != nil {
		t.Fatal(err)
	}
	got := make(chan string, 1)
	go func() {
		out, _ := wait.InvokableRun(bgCtx(t), `{}`)
		got <- out
	}()
	select {
	case out := <-got:
		t.Fatalf("wait returned before any message: %s", out)
	case <-time.After(50 * time.Millisecond):
	}
	serveLeadControl(context.Background(), strings.NewReader(`{"type":"steer","text":"skip /admin"}`+"\n"), ctrl, nil, reg, nil, nil, nil)
	select {
	case out := <-got:
		if !strings.Contains(out, "operator sent you a message") || !strings.Contains(out, "still running: recon") {
			t.Fatalf("wait output = %q", out)
		}
	case <-time.After(bgWaitTimeout):
		t.Fatal("wait_for_workers did not wake on an operator message")
	}
	if !ctrl.HasInstructionsFor("lead") {
		t.Fatal("waking must leave the message for the lead's next model call")
	}
}

// An order the worker never read returns with its result, once, and does not
// leak into the worker's next run.
func TestUnreadOrderReturnsWithResult(t *testing.T) {
	reg := NewWorkerRegistry(trivialFactory(t), 10, 4, 3)
	if _, err := reg.Spawn(context.Background(), []AgentSpec{{Role: RoleRecon, Task: "map it"}}, "lead", 1); err != nil {
		t.Fatal(err)
	}
	// OnDone runs after the last model call and before the worker leaves
	// inflight: the window in which an accepted order can no longer be read.
	reg.SetOnDone(func(name, out string, _ error) string {
		if !reg.Order(name, "focus on /admin") {
			t.Error("order refused while the worker was still in flight")
		}
		return out
	})
	if _, err := reg.Start("recon", `{"request":"go"}`, nil); err != nil {
		t.Fatal(err)
	}
	done, err := reg.WaitCompletions(bgCtx(t), nil)
	if err != nil || len(done) != 1 {
		t.Fatalf("completions = %v, err = %v", done, err)
	}
	if !strings.Contains(done[0].Text, "not delivered") || !strings.Contains(done[0].Text, "focus on /admin") {
		t.Fatalf("result lacks the unread order: %q", done[0].Text)
	}
	w, _ := reg.Worker("recon")
	if left := w.Inbox().drainOrders(); len(left) != 0 {
		t.Fatalf("order left for the next run: %v", left)
	}
}
