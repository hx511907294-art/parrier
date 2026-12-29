package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/cloudwego/eino/components/tool"
	"github.com/cloudwego/eino/components/tool/utils"

	"parrier/internal/events"
)

// agentFinishArgs is agent_finish's payload: the worker's structured
// completion report.
type agentFinishArgs struct {
	Summary         string                  `json:"summary" jsonschema:"description=What you tested and accomplished, with concrete evidence"`
	Success         *bool                   `json:"success,omitempty" jsonschema:"description=Whether the assigned task succeeded (default true)"`
	Findings        string                  `json:"findings,omitempty" jsonschema:"description=Narrative findings; confirmed issues must also use record_finding"`
	OpenItems       []string                `json:"open_items,omitempty" jsonschema:"description=Unresolved or untested items"`
	Recommendations []string                `json:"final_recommendations,omitempty" jsonschema:"description=Recommended next steps for the lead"`
	Technologies    []TechnologyObservation `json:"technologies,omitempty" jsonschema:"description=Product/version observations with evidence"`
}

// newAgentFinishTool builds agent_finish. lc receives the worker's open_items
// as needs_follow_up coverage rows (risk area = role).
func newAgentFinishTool(state *workerState, name, role string, lc *lifecycle) (tool.InvokableTool, error) {
	return utils.InferTool("agent_finish",
		"Terminate this worker and post a structured completion to the lead. Call it exactly once when the assigned task is done. Confirmed findings must still be filed with record_finding; this is narrative.",
		func(ctx context.Context, args *agentFinishArgs) (string, error) {
			summary := strings.TrimSpace(args.Summary)
			if summary == "" {
				return "", fmt.Errorf("summary is required and must not be empty")
			}
			success := true
			if args.Success != nil {
				success = *args.Success
			}
			c := WorkerCompletion{
				Name: name, Status: events.AgentCompleted, Success: success, Summary: summary,
				Findings: strings.TrimSpace(args.Findings), OpenItems: args.OpenItems,
				Recommendations: args.Recommendations, Technologies: args.Technologies,
			}
			state.Complete(c)
			if lc != nil {
				if err := lc.RecordOpenItems(name, role, args.OpenItems); err != nil {
					return "", fmt.Errorf("worker finished but open items were not recorded: %w", err)
				}
			}
			return fmt.Sprintf("worker %s finished (success=%v)", name, success), nil
		})
}

// Lead-facing completion caps. The full completion stays in the worker's saved
// history and recorded findings stay in the findings store; only the text the
// lead reads is capped.
const (
	completionTextCap = 2000
	completionListCap = 10
)

func capText(s string) string {
	if len(s) <= completionTextCap {
		return s
	}
	return strings.ToValidUTF8(s[:completionTextCap], "") + fmt.Sprintf("… [+%d chars]", len(s)-completionTextCap)
}

func capList(items []string) []string {
	out := make([]string, 0, min(len(items), completionListCap+1))
	for i, s := range items {
		if i == completionListCap {
			return append(out, fmt.Sprintf("+%d more", len(items)-completionListCap))
		}
		out = append(out, capText(s))
	}
	return out
}

// leadReport is the lead-facing form of a worker's final output: long text
// capped and the findings it filed listed by id. Output that is not a
// completion (a plain final text) is only capped.
func leadReport(out string, findingIDs []string) string {
	var c WorkerCompletion
	if err := json.Unmarshal([]byte(out), &c); err != nil || c.Status == "" {
		return capText(out)
	}
	c.FindingIDs = findingIDs
	c.Summary, c.Findings = capText(c.Summary), capText(c.Findings)
	c.OpenItems, c.Recommendations = capList(c.OpenItems), capList(c.Recommendations)
	for i := range c.Technologies {
		c.Technologies[i].Evidence = capText(c.Technologies[i].Evidence)
	}
	return marshalJSON(c)
}

// AgentSpecList unmarshals either a JSON array of AgentSpec or a JSON-encoded
// string containing that array (a common LLM tool-calling quirk for array
// parameters), while keeping the JSON schema as an array of AgentSpec.
type AgentSpecList []AgentSpec

// UnmarshalJSON accepts both `[...]` and `"[...]"`.
func (l *AgentSpecList) UnmarshalJSON(data []byte) error {
	trimmed := strings.TrimSpace(string(data))
	if strings.HasPrefix(trimmed, "\"") {
		var raw string
		if err := json.Unmarshal(data, &raw); err != nil {
			return err
		}
		var specs []AgentSpec
		if err := json.Unmarshal([]byte(raw), &specs); err != nil {
			return fmt.Errorf("agents must be a JSON array of {role, task} objects, not a truncated or malformed string: %w", err)
		}
		*l = specs
		return nil
	}
	var specs []AgentSpec
	if err := json.Unmarshal(data, &specs); err != nil {
		return err
	}
	*l = specs
	return nil
}

// workerSpawnArgs is the spawn_agents payload for the registry path.
type workerSpawnArgs struct {
	Agents AgentSpecList `json:"agents" jsonschema:"description=Worker specs (role + task). Batch size is bounded by max concurrent agents."`
}

// NewSpawnAgentsTool registers new workers scoped to one parent and starts each
// on its task in the background. It returns their names without waiting.
// started runs for every worker that was launched.
func NewSpawnAgentsTool(reg *WorkerRegistry, parent string, parentDepth int, started func(name string)) (tool.InvokableTool, error) {
	return utils.InferTool("spawn_agents",
		"Create worker agents (recon, exploit, validate, report, cleanup) and start each on its task in the background. Returns at once; collect results with wait_for_workers. The task is the whole brief a worker gets. To give a worker follow-up work after its result arrives, call it by name: it continues its own history. A single call is capped at max concurrent agents. Workers get the operator's connected MCP tools too, if any.",
		func(ctx context.Context, args *workerSpawnArgs) (string, error) {
			names, err := reg.Spawn(ctx, args.Agents, parent, parentDepth+1)
			if err != nil {
				return "", err
			}
			for _, name := range names {
				// An empty request makes the worker take its registered task.
				if _, err := reg.Start(name, "", nil); err != nil {
					return "", fmt.Errorf("start worker %s: %w", name, err)
				}
				started(name)
			}
			// The names come first: the event log keeps only the start of a result,
			// and the dashboard reads them from it.
			return marshalJSON(struct {
				Started []string `json:"started"`
				Next    string   `json:"next"`
			}{names, "They are running now; do not call them to start them. Collect results with wait_for_workers."}), nil
		})
}

type reportToLeadArgs struct {
	Message string `json:"message" jsonschema:"description=What you found, with the URL or evidence the lead needs to act on it"`
}

// newReportToLeadTool builds a worker's mid-run channel to the lead.
func newReportToLeadTool(reg *WorkerRegistry, name string) (tool.InvokableTool, error) {
	return utils.InferTool("report_to_lead",
		"Send the lead an interim finding while you keep working, so it can start other agents on it now. Call it as soon as you have something another agent could act on; do not wait for agent_finish.",
		func(_ context.Context, args *reportToLeadArgs) (string, error) {
			msg := strings.TrimSpace(args.Message)
			if msg == "" {
				return "", fmt.Errorf("message is required")
			}
			reg.Report(name, msg)
			return "sent to the lead; keep working", nil
		})
}

type sendToAgentArgs struct {
	Agent   string `json:"agent" jsonschema:"description=Name of a running worker, e.g. recon"`
	Message string `json:"message" jsonschema:"description=The new order, self-contained"`
}

// newSendToAgentTool builds the lead's channel to a running worker.
func newSendToAgentTool(reg *WorkerRegistry) (tool.InvokableTool, error) {
	return utils.InferTool("send_to_agent",
		"Send a new order to a worker that is still running; it reads it at its next step without restarting. For a worker that already finished, call it by name instead.",
		func(_ context.Context, args *sendToAgentArgs) (string, error) {
			msg := strings.TrimSpace(args.Message)
			if msg == "" {
				return "", fmt.Errorf("message is required")
			}
			if !reg.Order(args.Agent, msg) {
				return "", fmt.Errorf("worker %q is not running; call it by name to give it more work", args.Agent)
			}
			return "order queued for " + args.Agent + "; if it ends before reading it, the order comes back with its result", nil
		})
}

// NewWaitWorkersTool blocks until at least one background worker finishes, then
// returns every finished worker's result. tick (may be nil) is the run's
// liveness hook, called while blocked.
func NewWaitWorkersTool(reg *WorkerRegistry, tick func()) (tool.InvokableTool, error) {
	return utils.InferTool("wait_for_workers",
		"Block until at least one background worker finishes or sends an interim report, then return everything ready. Also returns when the operator sends you a message. Returns immediately when no worker is running. Call it when you have nothing else useful to do while workers run.",
		func(ctx context.Context, _ *struct{}) (string, error) {
			done, err := reg.WaitCompletions(ctx, tick)
			if err != nil {
				return "", err
			}
			running := reg.InFlight()
			if len(done) == 0 && len(running) == 0 {
				return "no workers running", nil
			}
			blocks := make([]string, 0, len(done)+2)
			if len(done) == 0 {
				blocks = append(blocks, "No result yet: the operator sent you a message. Read it and act on it, then call wait_for_workers again.")
			}
			for _, c := range done {
				blocks = append(blocks, "### "+c.Name+"\n"+c.Text)
			}
			if len(running) > 0 {
				blocks = append(blocks, "still running: "+strings.Join(running, ", "))
			}
			return strings.Join(blocks, "\n\n"), nil
		})
}

// NewListAgentsTool reports every spawned worker and its status.
func NewListAgentsTool(reg *WorkerRegistry) (tool.InvokableTool, error) {
	return utils.InferTool("list_agents",
		"List every spawned worker with role, task, depth, and status.",
		func(ctx context.Context, _ *struct{}) (string, error) {
			return marshalJSON(map[string]any{"agents": reg.List()}), nil
		})
}
