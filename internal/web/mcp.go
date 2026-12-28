package web

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os/exec"
	"slices"
	"strings"
	"time"

	"parrier/internal/launch"
)

// MCP servers are configured only here, in the dashboard. Env and header
// values are secrets: a GET shows the keys with masked values.

const mcpProbeTimeout = 60 * time.Second

func maskValues(m map[string]string) map[string]string {
	if m == nil {
		return nil
	}
	out := make(map[string]string, len(m))
	for k, v := range m {
		out[k] = launch.MaskKey(v)
	}
	return out
}

func mcpViews(servers []launch.MCPServer) []launch.MCPServer {
	out := []launch.MCPServer{}
	for _, s := range servers {
		s.Env, s.Headers = maskValues(s.Env), maskValues(s.Headers)
		out = append(out, s)
	}
	return out
}

func checkKeys(what string, m map[string]string) error {
	for k := range m {
		if k == "" || strings.ContainsAny(k, "= \t\r\n") {
			return errors.New(what + " names cannot be empty or contain = or spaces")
		}
	}
	return nil
}

func validateMCP(in launch.MCPServer, others []launch.MCPServer) error {
	if err := in.Validate(); err != nil {
		return err
	}
	if slices.ContainsFunc(others, func(s launch.MCPServer) bool { return s.Name == in.Name }) {
		return errors.New("an MCP server named " + in.Name + " already exists")
	}
	return errors.Join(checkKeys("env", in.Env), checkKeys("header", in.Headers))
}

// keepSecrets fills empty values from the stored ones; a key the edit leaves
// out is gone. It reports whether any stored value was kept.
func keepSecrets(in, old map[string]string) (kept bool) {
	for k, v := range in {
		if prev, ok := old[k]; ok && v == "" {
			in[k], kept = prev, true
		}
	}
	return kept
}

func mcpIndex(f *launch.StoreFile, name string) (int, error) {
	i := slices.IndexFunc(f.MCPServers, func(s launch.MCPServer) bool { return s.Name == name })
	if i < 0 {
		return i, errors.New("unknown MCP server")
	}
	return i, nil
}

func (s *Server) postMCP(w http.ResponseWriter, r *http.Request) {
	var in launch.MCPServer
	if !decode(w, r, &in) {
		return
	}
	done(w, s.updateStore(func(f *launch.StoreFile) error {
		if err := validateMCP(in, f.MCPServers); err != nil {
			return err
		}
		f.MCPServers = append(f.MCPServers, in)
		return nil
	}))
}

// putMCP replaces a server, possibly renaming it. The on/off switch is kept:
// only putMCPEnabled changes it.
func (s *Server) putMCP(w http.ResponseWriter, r *http.Request) {
	var in launch.MCPServer
	if !decode(w, r, &in) {
		return
	}
	done(w, s.updateStore(func(f *launch.StoreFile) error {
		i, err := mcpIndex(f, r.PathValue("name"))
		if err != nil {
			return err
		}
		old := f.MCPServers[i]
		keepSecrets(in.Env, old.Env)
		if keepSecrets(in.Headers, old.Headers) && in.URL != old.URL {
			return errors.New("changing the URL needs the header values again, so a saved secret is never sent to a new place")
		}
		in.Enabled = old.Enabled
		if err := validateMCP(in, slices.Delete(slices.Clone(f.MCPServers), i, i+1)); err != nil {
			return err
		}
		f.MCPServers[i] = in
		return nil
	}))
}

func (s *Server) deleteMCP(w http.ResponseWriter, r *http.Request) {
	done(w, s.updateStore(func(f *launch.StoreFile) error {
		i, err := mcpIndex(f, r.PathValue("name"))
		if err == nil {
			f.MCPServers = slices.Delete(f.MCPServers, i, i+1)
		}
		return err
	}))
}

func (s *Server) putMCPEnabled(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Enabled bool `json:"enabled"`
	}
	if !decode(w, r, &in) {
		return
	}
	done(w, s.updateStore(func(f *launch.StoreFile) error {
		i, err := mcpIndex(f, r.PathValue("name"))
		if err == nil {
			f.MCPServers[i].Enabled = in.Enabled
		}
		return err
	}))
}

// postMCPTest connects one saved server in a throwaway sandbox (the engine's
// mcp-probe) and answers {"tools":[...]} or {"error":"..."}.
func (s *Server) postMCPTest(w http.ResponseWriter, r *http.Request) {
	f, err := s.store.Load()
	i := 0
	if err == nil {
		i, err = mcpIndex(&f, r.PathValue("name"))
	}
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	in, _ := json.Marshal(f.MCPServers[i]) // real secrets, on stdin only
	ctx, cancel := context.WithTimeout(r.Context(), mcpProbeTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, s.runs.engineBin, "mcp-probe", "--output", s.runs.runsDir)
	cmd.Stdin = bytes.NewReader(in)
	cmd.WaitDelay = 5 * time.Second
	out, runErr := cmd.Output()
	var res struct {
		Tools []string `json:"tools"`
		Error string   `json:"error"`
	}
	switch {
	case ctx.Err() != nil:
		res.Error = "the test did not finish in 60 seconds"
	case json.Unmarshal(out, &res) != nil:
		res.Error = "the test could not run"
		if runErr != nil {
			res.Error += ": " + runErr.Error()
		}
	}
	if res.Error != "" {
		reply(w, map[string]string{"error": res.Error})
		return
	}
	if res.Tools == nil {
		res.Tools = []string{}
	}
	reply(w, map[string][]string{"tools": res.Tools})
}
