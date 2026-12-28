package web

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"parrier/internal/events"
	"parrier/internal/launch"
	"parrier/internal/report"
)

// Run states of the overview.
const (
	stateQueued   = "queued"
	stateStarting = "starting"
	stateRunning  = "running"
	stateWaiting  = "waiting" // an agent waits for the operator
	statePaused   = "paused"
	stateFinished = "finished"
	stateDead     = "dead"   // no run_finished and no living engine
	stateFailed   = "failed" // the engine exited before writing a run
)

// Agent is one agent of a live run, as the overview and its 3D view need it.
type Agent struct {
	Name   string `json:"name"`
	Role   string `json:"role"`
	Model  string `json:"model,omitempty"`
	Parent string `json:"parent,omitempty"`
	Status string `json:"status"` // running, or an agent_finished status
	Tool   string `json:"tool,omitempty"`
	// Calls counts tool calls and answers: the client compares it between polls
	// to show activity.
	Calls int `json:"calls"`
}

// Pending is one open approval or question.
type Pending struct {
	ID       string         `json:"id"`
	Agent    string         `json:"agent"`
	Tool     string         `json:"tool"`
	Args     map[string]any `json:"args,omitempty"` // what an approval lets run
	Text     string         `json:"text"`
	Options  []string       `json:"options,omitempty"`
	Default  string         `json:"default,omitempty"`
	Risk     string         `json:"risk,omitempty"`
	Reason   string         `json:"reason,omitempty"`
	Deadline int64          `json:"deadline_ms,omitempty"`
}

// Row is one run in the overview.
type Row struct {
	Name      string         `json:"name"`
	Target    string         `json:"target"`
	Mode      string         `json:"mode"`
	Model     string         `json:"model,omitempty"`
	State     string         `json:"state"`
	Outcome   string         `json:"outcome,omitempty"` // run_finished status, or run.json's
	Error     string         `json:"error,omitempty"`
	Cost      float64        `json:"cost"`
	Cap       float64        `json:"cap,omitempty"`
	CostKnown bool           `json:"cost_known"`
	Findings  map[string]int `json:"findings"`
	Leads     int            `json:"leads"`
	Agents    []Agent        `json:"agents"`
	Pending   []Pending      `json:"pending"`
	Started   int64          `json:"started_ms,omitempty"`
	Updated   int64          `json:"updated_ms,omitempty"`
	Owned     bool           `json:"owned"` // this dashboard holds its control pipe
	Resumable bool           `json:"resumable"`
}

// watch follows one run's event log and keeps only what the overview needs.
type watch struct {
	prev os.FileInfo
	off  int64
	// quiet drops notifications while catching up on a log that already
	// existed when the dashboard started.
	quiet bool

	target, model, outcome string
	paused                 bool
	cost, cap              float64
	costKnown              bool
	started                int64
	order                  []string
	agents                 map[string]*Agent
	pending                []Pending
	findings               map[string]string // id -> severity
	leads                  map[string]string
}

func newWatch(quiet bool) *watch {
	return &watch{quiet: quiet, costKnown: true, agents: map[string]*Agent{}, findings: map[string]string{}, leads: map[string]string{}}
}

// poll applies the log's new lines, reporting noteworthy events.
func (w *watch) poll(dir string, note func(*events.Event)) {
	w.prev, w.off = launch.TailPass(filepath.Join(dir, launch.EventsFileName), w.prev, w.off, func(raw json.RawMessage) {
		var env events.Envelope
		if json.Unmarshal(raw, &env) != nil || env.Event == nil {
			return
		}
		w.apply(env.Event)
		if !w.quiet {
			note(env.Event)
		}
	})
	w.quiet = false
}

func (w *watch) agent(name string) *Agent {
	a := w.agents[name]
	if a == nil {
		a = &Agent{Name: name, Role: strings.TrimRight(name, "-0123456789"), Status: "running"}
		w.agents[name] = a
		w.order = append(w.order, name)
	}
	return a
}

func (w *watch) apply(e *events.Event) {
	switch e.Type {
	case "run_started":
		w.target, w.model = e.Target, e.Model
		if e.StartedAt != nil {
			w.started = *e.StartedAt
		}
	case "run_status_changed":
		w.paused = e.Status == events.StatusPaused
		if e.Status == events.StatusLive {
			w.outcome = "" // a resumed run is not finished any more
		}
	case "agent_started":
		// The lead starts once per engine: nobody waits any more for what an
		// engine that died had asked.
		if e.Name == "lead" {
			w.pending, w.paused = nil, false
		}
		a := w.agent(e.Name)
		a.Role, a.Model, a.Parent, a.Status = e.Role, e.Model, e.Parent, "running"
	case "agent_finished":
		w.agent(e.Name).Status = e.Status
	case "tool_call":
		a := w.agent(e.Agent)
		a.Tool = e.Tool
		a.Calls++
	case "agent_message", "agent_thought":
		if a := w.agents[e.Agent]; a != nil { // "engine" and "control" are not agents
			a.Calls++
		}
	case "finding_recorded":
		w.findings[e.ID] = strings.ToLower(e.Severity)
		delete(w.leads, e.ID)
	case "finding_lead_recorded":
		w.leads[e.ID] = strings.ToLower(e.Severity)
	case "finding_status_changed":
		id := e.ID
		if id == "" {
			id = e.FindingID
		}
		if e.ToStatus == "confirmed" || e.ToStatus == "rejected" {
			if sev, ok := w.leads[id]; ok && e.ToStatus == "confirmed" {
				w.findings[id] = sev
			}
			delete(w.leads, id)
		}
		if e.ToStatus == "rejected" {
			delete(w.findings, id)
		}
	case "budget_updated":
		if e.SpentUSD != nil {
			w.cost = *e.SpentUSD
		}
		if e.CapUSD != nil {
			w.cap = *e.CapUSD
		}
		if e.CostComplete != nil {
			w.costKnown = *e.CostComplete
		}
	case "decision_requested":
		text := e.Text
		if e.Question != "" {
			text = e.Question
		}
		w.dropPending(e.ID)
		w.pending = append(w.pending, Pending{ID: e.ID, Agent: e.Agent, Tool: e.Tool, Args: e.Args, Text: text,
			Options: e.Options, Default: e.Default, Risk: e.Risk, Reason: e.Reason, Deadline: e.DeadlineMS})
	case "decision_resolved":
		w.dropPending(e.ID)
	case "run_finished":
		w.outcome, w.pending, w.paused = e.Status, nil, false
	}
}

func (w *watch) dropPending(id string) {
	kept := w.pending[:0]
	for _, p := range w.pending {
		if p.ID != id {
			kept = append(kept, p)
		}
	}
	w.pending = kept
}

func (w *watch) fill(r *Row) {
	if w.target != "" {
		r.Target = w.target
	}
	r.Model, r.Cap, r.CostKnown, r.Outcome = w.model, w.cap, w.costKnown, w.outcome
	r.Cost = max(r.Cost, w.cost)
	r.Started = w.started
	r.Leads = len(w.leads)
	r.Findings = map[string]int{}
	for _, sev := range w.findings {
		r.Findings[sev]++
	}
	for _, name := range w.order {
		r.Agents = append(r.Agents, *w.agents[name])
	}
	r.Pending = append(r.Pending, w.pending...)
}

// diskRow is what a run directory says about itself. ok is false when it holds
// no readable run.json.
func diskRow(dir string) (Row, bool) {
	r := Row{Name: filepath.Base(dir), Findings: map[string]int{}, Agents: []Agent{}, Pending: []Pending{}, CostKnown: true}
	rec, err := report.ReadRunRecord(dir)
	if err != nil {
		return r, false
	}
	r.Mode, r.Outcome, r.Cost = rec.ScanMode, rec.Status, rec.LLMUsage.Cost
	r.Resumable = rec.Status != "completed"
	if len(rec.TargetsInfo) > 0 {
		r.Target = rec.TargetsInfo[0].Original
	}
	if t, err := time.Parse(time.RFC3339, rec.StartTime); err == nil {
		r.Started = t.UnixMilli()
	}
	if fi, err := os.Stat(filepath.Join(dir, "run.json")); err == nil {
		r.Updated = fi.ModTime().UnixMilli()
	}
	found, _ := report.ReadVulnerabilities(dir)
	for _, f := range found {
		r.Findings[strings.ToLower(f.Severity)]++
	}
	leads, _ := report.ReadLeads(dir)
	r.Leads = len(leads)
	return r, true
}

// stateOrder puts what needs the operator first.
var stateOrder = map[string]int{stateWaiting: 0, stateStarting: 1, stateRunning: 1, statePaused: 1, stateQueued: 2,
	stateFailed: 3, stateDead: 3, stateFinished: 3}

func sortRows(rows []Row) {
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := stateOrder[rows[i].State], stateOrder[rows[j].State]
		if a != b {
			return a < b
		}
		if a == 2 {
			return false // the queue keeps its own order
		}
		return rows[i].Started > rows[j].Started
	})
}
