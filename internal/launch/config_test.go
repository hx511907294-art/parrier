package launch

import (
	"strings"
	"testing"

	"parrier/internal/config"
)

// engineSettings is what the engine reads from the environment it is given.
func engineSettings(t *testing.T, c RunConfig) config.Settings {
	t.Helper()
	env := map[string]string{} // exec keeps the last duplicate
	for _, kv := range NewSupervisor(c).Env() {
		k, v, _ := strings.Cut(kv, "=")
		env[k] = v
	}
	s, err := config.Load(func(k string) string {
		if strings.HasPrefix(k, "PARRIER_API_") || strings.HasPrefix(k, "LLM_API_") || k == "PARRIER_MODEL" {
			return env[k]
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestSavedKeyGoesOnlyToItsOwnProvider(t *testing.T) {
	t.Setenv("PARRIER_API_BASE", "https://env.invalid/v1")
	t.Setenv("LLM_API_BASE", "https://other.invalid/v1")
	t.Setenv("PARRIER_API_KEY", "env-key")
	t.Setenv("PARRIER_MODEL", "env-model")

	var saved RunConfig
	if err := saved.ApplyModels(&Profile{Label: "B", BaseURL: "https://b.invalid/v1", APIKey: "b-key", DefaultModel: "m"}, nil, nil); err != nil {
		t.Fatal(err)
	}
	if s := engineSettings(t, saved); s.APIKey != "b-key" || s.APIBase != "https://b.invalid/v1" {
		t.Errorf("saved provider: key %q goes to %q", s.APIKey, s.APIBase)
	}

	// Without a saved provider the environment decides, in the engine's own order.
	var fromEnv RunConfig
	if err := fromEnv.ApplyModels(nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	if s := engineSettings(t, fromEnv); s.APIKey != "env-key" || s.APIBase != "https://env.invalid/v1" {
		t.Errorf("environment: key %q goes to %q", s.APIKey, s.APIBase)
	}
}
