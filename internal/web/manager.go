package web

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"parrier/internal/events"
	"parrier/internal/launch"
	"parrier/internal/report"
)

// Launch is what the operator chose for one run. It is saved per run in the
// state directory, never in the run directory (which the run can write), and
// holds no key: only the provider profile's id.
type Launch struct {
	Target       string                           `json:"target"`
	App          string                           `json:"app,omitempty"` // file in the targets folder, instead of Target
	Instruction  string                           `json:"instruction,omitempty"`
	ScanMode     string                           `json:"scan_mode"`
	Budget       float64                          `json:"budget"`
	MaxTurns     int                              `json:"max_turns,omitempty"`
	Auto         bool                             `json:"auto"`
	StopWhenDone bool                             `json:"stop_when_done"`
	Coverage     string                           `json:"coverage"`
	Privacy      bool                             `json:"privacy"`
	Posture      string                           `json:"posture"`
	Provider     string                           `json:"provider"`        // "" = the PARRIER_* environment
	Model        string                           `json:"model,omitempty"` // instead of the provider's own
	Roles        map[string]launch.RoleAssignment `json:"roles,omitempty"`
	// MCP is the run's MCP servers: nil (absent or null) is the enabled ones,
	// empty is none. Saved with the run, so a resume keeps the selection.
	MCP []string `json:"mcp"`
}

func (l *Launch) validate() error {
	switch {
	case !slices.Contains([]string{"quick", "standard", "deep"}, l.ScanMode):
		return errors.New("scan mode must be quick, standard or deep")
	case !slices.Contains([]string{"light", "web-default", "api-default", "android"}, l.Coverage):
		return errors.New("unknown coverage profile")
	case !slices.Contains([]string{"quiet", "balanced", "loud"}, l.Posture):
		return errors.New("posture must be quiet, balanced or loud")
	case l.Budget < 0 || l.MaxTurns < 0:
		return errors.New("budget and turns cannot be negative")
	case len(l.Instruction) > 200_000:
		return errors.New("the instruction is longer than 200000 characters")
	case slices.ContainsFunc(l.MCP, func(n string) bool { return strings.Contains(n, ",") }):
		return errors.New("an MCP server name cannot contain a comma")
	}
	return nil
}

type child struct {
	sup *launch.Supervisor
	// ended is set when the process exits. exited follows once a sweep has read
	// what the run left, so a run that just ended never shows as someone else's.
	ended, exited bool
	live          bool // a sweep saw it running
}

type queued struct {
	name   string
	launch Launch
	resume bool
}

// manager owns the runs started from the dashboard and watches all the others.
type manager struct {
	runsDir, targetsDir, stateDir string
	proxyPath, engineBin          string
	max                           int
	store                         launch.Store
	note                          func(run string, r Row, e *events.Event) // e nil: the run died

	mu       sync.Mutex
	children map[string]*child
	queue    []queued
	watches  map[string]*watch
	states   map[string]report.LiveState
	ticked   bool // the first tick has established which runs already existed
	known    map[string]bool
	disk     map[string]cachedRow
}

type cachedRow struct {
	mod  time.Time
	size int64
	row  Row
}

func (m *manager) dir(name string) string { return filepath.Join(m.runsDir, name) }

func (m *manager) launchPath(name string) string {
	return filepath.Join(m.stateDir, "launches", name+".json")
}

// validName accepts exactly one visible path segment.
func validName(name string) bool {
	return name != "" && filepath.IsLocal(name) && !strings.ContainsAny(name, `/\:`) && !strings.HasPrefix(name, ".")
}

// tick refreshes liveness, follows live logs and starts queued runs.
func (m *manager) tick() {
	var ended []*child
	m.mu.Lock()
	for _, c := range m.children {
		if c.ended && !c.exited {
			ended = append(ended, c)
		}
	}
	m.mu.Unlock()
	states := report.SweepLiveness(m.runsDir)
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, c := range ended {
		c.exited = true
	}
	for name, state := range states {
		w := m.watches[name]
		fresh := !m.known[name]
		m.known[name] = true
		if w == nil && (state == report.Live || (m.ticked && fresh)) {
			w = newWatch(!m.ticked || !fresh)
			m.watches[name] = w
		}
		if w == nil {
			continue
		}
		was := m.states[name]
		if state == report.Live || was == report.Live || fresh || m.running(name) {
			w.poll(m.dir(name), func(e *events.Event) { m.note(name, m.row(name, state), e) })
		}
		if m.ticked && was == report.Live && state == report.Zombie && !fresh {
			w.pending = nil
			m.note(name, m.row(name, state), nil)
		}
	}
	m.states, m.ticked = states, true
	for name, c := range m.children {
		c.live = c.live || states[name] == report.Live
	}
	for name := range m.watches {
		if _, ok := states[name]; !ok {
			delete(m.watches, name)
		}
	}
	m.pump()
}

func (m *manager) running(name string) bool {
	c := m.children[name]
	return c != nil && !c.exited
}

// pump starts queued runs while there is room.
func (m *manager) pump() {
	for len(m.queue) > 0 {
		n := 0
		for _, c := range m.children {
			if !c.exited {
				n++
			}
		}
		if n >= m.max {
			return
		}
		q := m.queue[0]
		m.queue = m.queue[1:]
		if err := m.start(q); err != nil {
			m.failed(q, err)
		}
	}
}

// failed keeps the reason of a queued run that could not start where the
// overview shows it: the run's own log.
func (m *manager) failed(q queued, err error) {
	_ = os.MkdirAll(m.dir(q.name), 0o755)
	_ = os.WriteFile(filepath.Join(m.dir(q.name), launch.ChildLogName), []byte(err.Error()+"\n"), 0o644)
	m.children[q.name] = &child{exited: true}
}

func (m *manager) config(name string, l Launch, resume bool) (launch.RunConfig, error) {
	f, err := m.store.Load()
	if err != nil {
		return launch.RunConfig{}, err
	}
	cfg := launch.RunConfig{
		Target: l.Target, Instruction: strings.TrimSpace(l.Instruction), RunName: name,
		Budget: l.Budget, MaxTurns: l.MaxTurns, RunsDir: m.runsDir, ProxyPoolPath: m.proxyPath,
		Posture: l.Posture, Privacy: l.Privacy, Engine: f.EngineSettings, ScanMode: l.ScanMode,
		AndroidDevice: os.Getenv("PARRIER_ANDROID_DEVICE"), Auto: l.Auto, CoverageProfile: l.Coverage,
		StopWhenDone: l.StopWhenDone && strings.TrimSpace(l.Instruction) != "",
		BinPath:      m.engineBin, Resume: resume, MCP: l.MCP,
	}
	if cfg.MaxTurns == 0 {
		cfg.MaxTurns = f.MaxTurns
	}
	if l.App != "" {
		cfg.Target = filepath.Join(m.targetsDir, l.App)
	}
	var selected *launch.Profile
	if l.Provider != "" {
		p, ok := launch.ProfileByID(f.Profiles, l.Provider)
		if !ok {
			return cfg, fmt.Errorf("provider %q no longer exists, choose another", l.Provider)
		}
		if model := strings.TrimSpace(l.Model); model != "" {
			p.DefaultModel = model
		}
		selected = &p
	}
	if err := cfg.ApplyModels(selected, l.Roles, f.Profiles); err != nil {
		return cfg, err
	}
	if l.Budget > 0 && cfg.Budget == 0 {
		return cfg, errors.New("a budget needs prices for every model; set them in settings, or use 0 for no budget")
	}
	return cfg, nil
}

func (m *manager) start(q queued) error {
	cfg, err := m.config(q.name, q.launch, q.resume)
	if err != nil {
		return err
	}
	sup := launch.NewSupervisor(cfg)
	if err := sup.Start(); err != nil {
		return err
	}
	c := &child{sup: sup}
	m.children[q.name] = c
	go func() {
		<-sup.Wait()
		m.mu.Lock()
		c.ended = true
		m.mu.Unlock()
	}()
	return nil
}

// submit validates a new run and queues it; the returned name is its run name.
func (m *manager) submit(l Launch) (string, error) {
	if err := l.validate(); err != nil {
		return "", err
	}
	label := l.App
	if l.App != "" {
		if !slices.Contains(m.apps(), l.App) {
			return "", errors.New("that file is not in the targets folder")
		}
		l.Target = ""
	} else {
		res := launch.ResolveTarget(l.Target, nil)
		if res.Err != nil {
			return "", res.Err
		}
		if !res.Found || res.Mode == launch.ModeStatic {
			return "", errors.New("give a URL, a host, an IP address or android://package")
		}
		l.Target, label = res.Target, res.Target
	}
	return m.enqueue(queued{name: launch.RunNameFor("web", label), launch: l})
}

func (m *manager) enqueue(q queued) (string, error) {
	if _, err := m.config(q.name, q.launch, q.resume); err != nil {
		return "", err // tell the operator now, not when its turn comes
	}
	if err := writeJSON(m.launchPath(q.name), q.launch); err != nil {
		return "", err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.queue = append(m.queue, q)
	m.pump()
	return q.name, nil
}

// saved returns the choices a run started with. Without them (a console or CLI
// run) it returns the safest ones: supervised, with masking on.
func (m *manager) saved(name string) (l Launch, found bool, err error) {
	if err := readJSON(m.launchPath(name), &l); err == nil {
		return l, true, nil
	}
	rec, err := report.ReadRunRecord(m.dir(name))
	if err != nil {
		return l, false, errors.New("this run has no readable run.json")
	}
	f, err := m.store.Load()
	if err != nil {
		return l, false, err
	}
	l = Launch{ScanMode: rec.ScanMode, Instruction: rec.UserInstruction, Privacy: true, Posture: "balanced", Coverage: "light", Provider: f.Selected, Roles: f.RoleModels}
	if len(rec.TargetsInfo) > 0 {
		l.Target = rec.TargetsInfo[0].Original
	}
	return l, false, nil
}

func (m *manager) resume(name string, l Launch) error {
	if err := l.validate(); err != nil {
		return err
	}
	old, _, err := m.saved(name)
	if err != nil {
		return err
	}
	l.Target, l.App = old.Target, old.App // the engine takes the target from run.json
	row, ok := m.get(name)
	if !ok || !row.Resumable || (row.State != stateDead && row.State != stateFinished) {
		return errors.New("only a run that stopped before completing can be resumed")
	}
	_, err = m.enqueue(queued{name: name, launch: l, resume: true})
	return err
}

func (m *manager) unqueue(name string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	n := len(m.queue)
	m.queue = slices.DeleteFunc(m.queue, func(q queued) bool { return q.name == name })
	return len(m.queue) < n
}

var controlTypes = []string{"pause", "resume", "seize", "steer", "decision", "extend", "stop_agent"}

func (m *manager) control(name string, v launch.ControlVerb) error {
	if !slices.Contains(controlTypes, v.Type) {
		return errors.New("unknown control command")
	}
	m.mu.Lock()
	c := m.children[name]
	m.mu.Unlock()
	if c == nil {
		return errors.New("this run was not started from the dashboard, so it is read-only here")
	}
	return c.sup.Send(v)
}

// row builds one overview row. The caller holds mu.
func (m *manager) row(name string, state report.LiveState) Row {
	dir := m.dir(name)
	r, onDisk := m.cached(dir)
	w := m.watches[name]
	if w != nil {
		w.fill(&r)
		if fi, err := os.Stat(filepath.Join(dir, launch.EventsFileName)); err == nil {
			r.Updated = max(r.Updated, fi.ModTime().UnixMilli())
		}
	}
	r.Owned = m.running(name)
	switch {
	case state == report.Live && len(r.Pending) > 0:
		r.State = stateWaiting
	case state == report.Live && w != nil && w.paused:
		r.State = statePaused
	case state == report.Live:
		r.State = stateRunning
	case r.Owned && !m.children[name].live:
		r.State = stateStarting
	case !onDisk:
		r.State, r.Error = stateFailed, logTail(filepath.Join(dir, launch.ChildLogName))
	case state == report.Terminal:
		r.State = stateFinished
	default:
		r.State, r.Pending = stateDead, []Pending{}
	}
	return r
}

// cached avoids parsing every finished run on every poll.
func (m *manager) cached(dir string) (Row, bool) {
	fi, err := os.Stat(filepath.Join(dir, "run.json"))
	if err != nil {
		return diskRow(dir)
	}
	name := filepath.Base(dir)
	if c, ok := m.disk[name]; ok && c.mod.Equal(fi.ModTime()) && c.size == fi.Size() {
		return cloneRow(c.row), true
	}
	r, ok := diskRow(dir)
	if ok {
		m.disk[name] = cachedRow{fi.ModTime(), fi.Size(), cloneRow(r)}
	}
	return r, ok
}

func cloneRow(r Row) Row {
	r.Agents, r.Pending = slices.Clone(r.Agents), slices.Clone(r.Pending)
	return r
}

func (m *manager) list() []Row {
	m.mu.Lock()
	defer m.mu.Unlock()
	rows := []Row{}
	waiting := map[string]bool{}
	for _, q := range m.queue {
		waiting[q.name] = true
		target := q.launch.Target
		if q.launch.App != "" {
			target = q.launch.App
		}
		rows = append(rows, Row{Name: q.name, Target: target, Mode: q.launch.ScanMode, State: stateQueued, Cap: q.launch.Budget,
			CostKnown: true, Findings: map[string]int{}, Agents: []Agent{}, Pending: []Pending{}})
	}
	names := map[string]bool{}
	for name := range m.states {
		names[name] = true
	}
	for name := range m.children {
		names[name] = true
	}
	for name := range names {
		if waiting[name] || !validName(name) {
			continue
		}
		if r := m.row(name, m.state(name)); r.State != stateFailed || m.children[name] != nil {
			rows = append(rows, r) // a stray directory is not a run
		}
	}
	sortRows(rows)
	return rows
}

func (m *manager) state(name string) report.LiveState {
	if s, ok := m.states[name]; ok {
		return s
	}
	return report.Zombie
}

func (m *manager) get(name string) (Row, bool) {
	for _, r := range m.list() {
		if r.Name == name {
			return r, true
		}
	}
	return Row{}, false
}

// apps lists the app files an operator put in the targets folder.
func (m *manager) apps() []string {
	out := []string{}
	entries, _ := os.ReadDir(m.targetsDir)
	for _, e := range entries {
		if e.Type().IsRegular() && !strings.HasPrefix(e.Name(), ".") {
			out = append(out, e.Name())
		}
	}
	return out
}

func logTail(path string) string {
	raw, err := os.ReadFile(path)
	if err != nil {
		return "the engine did not start"
	}
	if len(raw) > 2000 {
		raw = raw[len(raw)-2000:]
	}
	return strings.TrimSpace(strings.ToValidUTF8(string(raw), ""))
}
