package launch

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Prices are per-million-token prices, edited in the provider panel
// (`p` on a profile) and forwarded as PARRIER_PRICE_* at launch. A zero rate
// means unknown: omitempty cannot tell 0.00 from a blank field, and inventing
// a number would lie to the budget meter.
type Prices struct {
	InputMtok       float64 `json:"input_mtok,omitempty"`
	CachedInputMtok float64 `json:"cached_input_mtok,omitempty"`
	OutputMtok      float64 `json:"output_mtok,omitempty"`
}

func (p *Prices) Empty() bool {
	return p == nil || (p.InputMtok <= 0 && p.CachedInputMtok <= 0 && p.OutputMtok <= 0)
}

// Complete reports whether every billable rate is known. The engine refuses a
// budget>0 run on incomplete pricing (config_error), so this is the launch
// gate: anything less runs unbudgeted.
func (p *Prices) Complete() bool {
	return p != nil && p.InputMtok > 0 && p.CachedInputMtok > 0 && p.OutputMtok > 0
}

// Partial is some rates set but not all: shown honestly in the profile row and
// treated as unknown at launch.
func (p *Prices) Partial() bool { return !p.Empty() && !p.Complete() }

// Label is the profile row tag: input/cached/output, e.g. 0.27/0.07/1.1.
func (p *Prices) Label() string {
	if p == nil {
		return ""
	}
	mtok := func(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }
	return mtok(p.InputMtok) + "/" + mtok(p.CachedInputMtok) + "/" + mtok(p.OutputMtok)
}

// Profile is one saved provider connection. APIKey is the only secret
// in this package: it is masked by MaskKey everywhere it is rendered and never
// logged.
type Profile struct {
	ID           string   `json:"id"`
	Label        string   `json:"label"`
	Protocol     string   `json:"protocol"` // "openai" | "anthropic"
	BaseURL      string   `json:"base_url"`
	APIKey       string   `json:"api_key"`
	Models       []string `json:"models,omitempty"`
	ModelSource  string   `json:"model_source,omitempty"` // "fetched" | "curated"
	DefaultModel string   `json:"default_model,omitempty"`
	Prices       *Prices  `json:"prices,omitempty"`
}

// StoreFile is the on-disk shape:
//
//	{"selected": "id", "profiles": [...]}
type StoreFile struct {
	Selected   string                    `json:"selected,omitempty"`
	Profiles   []Profile                 `json:"profiles"`
	RoleModels map[string]RoleAssignment `json:"role_models,omitempty"`
	Posture    string                    `json:"posture,omitempty"` // quiet | balanced | loud
	// Privacy masks target data from the model provider (PARRIER_PRIVACY=mask).
	Privacy bool `json:"privacy,omitempty"`
	// MCPServers are edited in the web dashboard; see SelectMCP.
	MCPServers []MCPServer `json:"mcp_servers,omitempty"`
	EngineSettings
}

// EngineSettings are the /settings panel's values, forwarded to the engine as
// env/flags. Empty/zero means "engine default": nothing is sent.
type EngineSettings struct {
	TargetAllow  string `json:"target_allow,omitempty"`  // PARRIER_TARGET_ALLOW, comma list
	TargetBans   string `json:"target_bans,omitempty"`   // PARRIER_TARGET_BANS, comma list
	MaxTurns     int    `json:"max_turns,omitempty"`     // --max-turns
	MaxAgents    int    `json:"max_agents,omitempty"`    // PARRIER_MAX_CONCURRENT_AGENTS
	SandboxImage string `json:"sandbox_image,omitempty"` // PARRIER_SANDBOX_IMAGE
	// ReasoningEffort is the model's thinking effort: "" (auto), none, low,
	// medium, high, max — PARRIER_REASONING_EFFORT.
	ReasoningEffort string `json:"reasoning_effort,omitempty"`
	// ShodanKey is a secret, like Profile.APIKey — PARRIER_SHODAN_KEY.
	ShodanKey string `json:"shodan_key,omitempty"`
}

// Store is a fixed path, so tests can point it at a temp dir and the
// real binary always uses ~/.parrier/providers.json.
type Store struct {
	Path string
}

// StoreError is the typed failure the panel shows verbatim. A corrupt store
// must never be silently replaced: the operator would lose every key without
// being told.
type StoreError struct {
	path string
	err  error
}

func (e *StoreError) Error() string {
	return fmt.Sprintf("provider store %s: %v", e.path, e.err)
}

func (e *StoreError) Unwrap() error { return e.err }

// Path reports which file failed.
func (e *StoreError) Path() string { return e.path }

// DefaultProvidersPath is providers.json NEXT TO THE EXECUTABLE — a release
// folder carries its own config and keys, nothing global. Env wins (that is
// how the test suite stays hermetic), and a legacy ~/.parrier/providers.json
// migrates into the folder on first load so keys survive the switch.
func DefaultProvidersPath() string {
	if p := strings.TrimSpace(os.Getenv("PARRIER_PROVIDERS_PATH")); p != "" {
		return p
	}
	if exe, err := os.Executable(); err == nil && strings.TrimSpace(exe) != "" {
		return filepath.Join(filepath.Dir(exe), "providers.json")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, ".parrier", "providers.json")
}

// legacyHomeProvidersPath is the pre-portable location.
func legacyHomeProvidersPath() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, ".parrier", "providers.json")
}

// migrateLegacyStore copies ~/.parrier/providers.json into the portable
// folder's path once, returning the bytes (nil = nothing to adopt).
func migrateLegacyStore(path string) []byte {
	// An explicit PARRIER_PROVIDERS_PATH means full manual control (and is how
	// the test suite stays hermetic): no silent adoption from the home dir.
	if strings.TrimSpace(os.Getenv("PARRIER_PROVIDERS_PATH")) != "" {
		return nil
	}
	legacy := legacyHomeProvidersPath()
	if legacy == "" || legacy == path {
		return nil
	}
	src, err := os.ReadFile(legacy)
	if err != nil || len(src) == 0 {
		return nil
	}
	_ = os.MkdirAll(filepath.Dir(path), 0o755)
	if err := os.WriteFile(path, src, 0o600); err != nil {
		return nil
	}
	return src
}

// Load reads the store. A missing file is an empty store, not an error; an
// unreadable or undecodable file is a *StoreError.
func (s Store) Load() (StoreFile, error) {
	if s.Path == "" {
		return StoreFile{}, nil
	}
	data, err := os.ReadFile(s.Path)
	if errors.Is(err, fs.ErrNotExist) {
		// First run from a portable folder: adopt the legacy ~/.parrier store
		// once, so the operator's keys survive the move. A failure to copy is
		// not fatal — the store just starts empty.
		if data = migrateLegacyStore(s.Path); len(data) == 0 {
			return StoreFile{}, nil
		}
	} else if err != nil {
		return StoreFile{}, &StoreError{path: s.Path, err: err}
	}
	if strings.TrimSpace(string(data)) == "" {
		return StoreFile{}, nil
	}
	var f StoreFile
	if err := json.Unmarshal(data, &f); err != nil {
		// Migration: the first draft of this file was a bare profile array.
		var legacy []Profile
		if legacyErr := json.Unmarshal(data, &legacy); legacyErr == nil {
			return StoreFile{Profiles: legacy}, nil
		}
		return StoreFile{}, &StoreError{path: s.Path, err: fmt.Errorf("invalid JSON: %w", err)}
	}
	// Kimi for Coding left the moonshot platform: coding-plan keys are refused
	// on api.moonshot.ai. Rewrite stored profiles to the current gateway once
	// at load; the next save persists it.
	for i := range f.Profiles {
		if strings.TrimRight(f.Profiles[i].BaseURL, "/") == "https://api.moonshot.ai/anthropic" {
			f.Profiles[i].BaseURL = "https://api.kimi.ai/coding/"
		}
	}
	return f, nil
}

// Save writes the store atomically (temp file + rename) so a crash mid-write
// cannot truncate the only copy of the operator's keys. The file is 0600.
func (s Store) Save(f StoreFile) error {
	if s.Path == "" {
		return errors.New("provider store: no path")
	}
	dir := filepath.Dir(s.Path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return &StoreError{path: s.Path, err: err}
	}
	data, err := json.MarshalIndent(f, "", "  ")
	if err != nil {
		return &StoreError{path: s.Path, err: err}
	}
	data = append(data, '\n')

	tmp, err := os.CreateTemp(dir, ".providers-*.json")
	if err != nil {
		return &StoreError{path: s.Path, err: err}
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName) // no-op after a successful rename

	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return &StoreError{path: s.Path, err: err}
	}
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return &StoreError{path: s.Path, err: err}
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return &StoreError{path: s.Path, err: err}
	}
	if err := tmp.Close(); err != nil {
		return &StoreError{path: s.Path, err: err}
	}
	if err := os.Rename(tmpName, s.Path); err != nil {
		return &StoreError{path: s.Path, err: err}
	}
	return nil
}
