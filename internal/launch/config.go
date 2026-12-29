package launch

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
)

// NormalizeScopeList turns a comma/space separated host list into the comma
// form the engine reads. Entries are domains, never URLs.
func NormalizeScopeList(raw string) (string, error) {
	var out []string
	for _, f := range strings.FieldsFunc(raw, func(r rune) bool { return r == ',' || r == ' ' || r == '\t' }) {
		if strings.Contains(f, "/") || strings.Contains(f, ":") {
			return "", fmt.Errorf("%q is not a bare domain · use example.com, not a URL", f)
		}
		out = append(out, f)
	}
	return strings.Join(out, ","), nil
}

// PricesFromEnv reads the PARRIER_PRICE_* overrides the engine already honors.
// Partial env pricing is unknown, not half-known: it yields nil so the launch
// goes unbudgeted instead of dying on config_error.
func PricesFromEnv() *Prices {
	get := func(key string) float64 {
		v, err := strconv.ParseFloat(strings.TrimSpace(os.Getenv(key)), 64)
		if err != nil || v <= 0 {
			return 0
		}
		return v
	}
	p := &Prices{
		InputMtok:       get("PARRIER_PRICE_INPUT_PER_MTOK"),
		CachedInputMtok: get("PARRIER_PRICE_CACHED_INPUT_PER_MTOK"),
		OutputMtok:      get("PARRIER_PRICE_OUTPUT_PER_MTOK"),
	}
	if !p.Complete() {
		return nil
	}
	return p
}

// RunsRootDefault is where runs live: PARRIER_RUNS_DIR (the container sets /runs),
// else ./parrier_runs for a checkout run directly on the host.
func RunsRootDefault() string {
	if v := strings.TrimSpace(os.Getenv("PARRIER_RUNS_DIR")); v != "" {
		return v
	}
	return "parrier_runs"
}

// ApplyModels fills in the model connection: the selected profile (nil means
// the documented env vars) and the per-role overrides. Without complete pricing
// for every model the budget is dropped, because the engine refuses a budgeted
// run it cannot price; the caller compares Budget to tell the operator.
func (c *RunConfig) ApplyModels(selected *Profile, roles map[string]RoleAssignment, profiles []Profile) error {
	roleModels, incompletePricing, err := ResolveRoleModels(roles, profiles)
	if err != nil {
		return err
	}
	c.RoleModels = roleModels
	if incompletePricing {
		c.Budget = 0
	}
	if selected != nil {
		if strings.TrimSpace(selected.DefaultModel) == "" {
			return fmt.Errorf("%s has no model · /model to pick one", selected.Label)
		}
		c.Model, c.APIKey = selected.DefaultModel, selected.APIKey
		c.BaseURL, c.Protocol = selected.BaseURL, selected.Protocol
		c.Prices = selected.Prices
		if !c.Prices.Complete() {
			c.Prices = nil
		}
	} else {
		c.Model, c.APIKey = os.Getenv("PARRIER_MODEL"), os.Getenv("PARRIER_API_KEY")
		c.BaseURL, c.Protocol = os.Getenv("PARRIER_API_BASE"), os.Getenv("PARRIER_PROTOCOL")
		if strings.TrimSpace(c.BaseURL) == "" { // the engine's order
			c.BaseURL = os.Getenv("LLM_API_BASE")
		}
		c.Prices = PricesFromEnv()
	}
	if c.Prices == nil {
		c.Budget = 0
	}
	if strings.TrimSpace(c.Model) == "" {
		return errors.New("no model · connect a provider (/model) or set PARRIER_MODEL")
	}
	return nil
}
