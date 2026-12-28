package agent

import (
	"strings"
	"testing"
)

func TestEndTodoWaitsForEveryWorker(t *testing.T) {
	r := &WorkerRegistry{byName: map[string]*WorkerInfo{}}
	add := func(name, todo, status string) {
		r.byName[name] = &WorkerInfo{Name: name, TodoID: todo, Status: status}
		r.order = append(r.order, name)
	}
	end := func(name string, ok bool) string {
		r.SetStatus(name, "completed")
		return r.EndTodo(name, ok)
	}
	add("a", "todo-1", workerRunning)
	add("b", "todo-1", workerIdle)
	add("c", "todo-2", workerRunning)

	if got := end("a", true); got != "in_progress" {
		t.Fatalf("first of two = %q, want in_progress", got)
	}
	if got := end("b", true); got != "done" {
		t.Fatalf("last of two = %q, want done", got)
	}
	if got := end("c", false); got != "blocked" {
		t.Fatalf("lone failure = %q, want blocked", got)
	}
	// One failure keeps the shared todo blocked until that worker succeeds.
	if got := end("b", false); got != "blocked" {
		t.Fatalf("failed retry = %q, want blocked", got)
	}
	if got := end("a", true); got != "blocked" {
		t.Fatalf("sibling still failed = %q, want blocked", got)
	}
	if got := end("b", true); got != "done" {
		t.Fatalf("successful retry = %q, want done", got)
	}
}

func TestPartitionedLeadPlansBeforeRecon(t *testing.T) {
	prompt := systemPrompt(NormalizeForTest(t, "https://example.com/"), "deep", "", "", "balanced", true)
	if strings.Contains(prompt, "seeds your todo") {
		t.Fatal("prompt still waits for recon to seed the todo list")
	}
	if !strings.Contains(prompt, "add your initial plan with the todo tool, then spawn_agents for a recon worker") {
		t.Fatalf("prompt does not ask for a plan before recon:\n%s", prompt)
	}
}
