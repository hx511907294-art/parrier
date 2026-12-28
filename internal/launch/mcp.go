package launch

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"
)

// MCPServer is one operator-configured MCP server, edited in the web dashboard.
// Env and Headers values are secrets.
type MCPServer struct {
	Name            string            `json:"name"`
	Description     string            `json:"description"` // shown to the lead verbatim
	Enabled         bool              `json:"enabled,omitempty"`
	Transport       string            `json:"transport"` // "stdio" | "http"
	Command         string            `json:"command,omitempty"`
	Args            []string          `json:"args,omitempty"`
	Env             map[string]string `json:"env,omitempty"`
	URL             string            `json:"url,omitempty"`
	Headers         map[string]string `json:"headers,omitempty"`
	AllowedTools    []string          `json:"allowed_tools,omitempty"`
	CallTimeoutSecs int               `json:"call_timeout_seconds,omitempty"` // 0 = default
}

// The name prefixes tool names: mcp_<name>__<tool>.
var mcpName = regexp.MustCompile(`^[a-z0-9_-]{1,32}$`)

// Validate reports why a server cannot be used.
func (s MCPServer) Validate() error {
	if !mcpName.MatchString(s.Name) {
		return errors.New("name must be 1-32 characters of a-z, 0-9, _ or -")
	}
	if strings.TrimSpace(s.Description) == "" {
		return errors.New("description is required")
	}
	if utf8.RuneCountInString(s.Description) > 1000 {
		return errors.New("description is longer than 1000 characters")
	}
	switch s.Transport {
	case "stdio":
		if strings.TrimSpace(s.Command) == "" {
			return errors.New("stdio transport needs a command")
		}
	case "http":
		// The parse error is not echoed: a URL can carry a token.
		u, err := url.Parse(s.URL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return errors.New("http transport needs an http or https URL")
		}
	default:
		return fmt.Errorf("transport %q is not stdio or http", s.Transport)
	}
	if s.CallTimeoutSecs < 0 {
		return errors.New("call timeout cannot be negative")
	}
	return nil
}

// SelectMCP resolves a run's selection (PARRIER_MCP): "" is every enabled
// server in config order, "none" is nothing, otherwise a comma list of names,
// in that order, enabled or not. Unknown and invalid servers are warnings.
func SelectMCP(all []MCPServer, selection string) (chosen []MCPServer, warnings []string) {
	selection = strings.TrimSpace(selection)
	if strings.EqualFold(selection, "none") {
		return nil, nil
	}
	var names []string
	byName := map[string]MCPServer{}
	for _, s := range all {
		byName[s.Name] = s
		if selection == "" && s.Enabled {
			names = append(names, s.Name)
		}
	}
	if selection != "" {
		names = strings.Split(selection, ",")
	}
	seen := map[string]bool{}
	for _, name := range names {
		name = strings.TrimSpace(name)
		// An empty name is a stray comma in a selection, but a broken entry
		// in the config.
		if seen[name] || (name == "" && selection != "") {
			continue
		}
		seen[name] = true
		s, ok := byName[name]
		if !ok {
			warnings = append(warnings, fmt.Sprintf("MCP server %s skipped: not configured", name))
			continue
		}
		if err := s.Validate(); err != nil {
			warnings = append(warnings, fmt.Sprintf("MCP server %s skipped: %v", name, err))
			continue
		}
		chosen = append(chosen, s)
	}
	return chosen, warnings
}
