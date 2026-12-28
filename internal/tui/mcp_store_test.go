package tui

import (
	"path/filepath"
	"reflect"
	"testing"

	"parrier/internal/launch"
)

// The store is shared with the web dashboard: a console save must keep the
// MCP servers, including ones added after the console read the file.
func TestTUISavesKeepMCPServers(t *testing.T) {
	want := []launch.MCPServer{{
		Name: "inv", Description: "d", Transport: "stdio", Command: "srv",
		Env: map[string]string{"TOKEN": "secret"},
	}}
	for name, save := range map[string]func(path string) func() error{
		"panel persist": func(path string) func() error {
			p := newProvidersPanel(providerStore{Path: path}, newTheme(true))
			return func() error {
				p.persist()
				if p.errText != "" {
					t.Error(p.errText)
				}
				return nil
			}
		},
		"saveSettings": func(path string) func() error {
			return (&model{providersPath: path}).saveSettings
		},
	} {
		t.Run(name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "providers.json")
			store := providerStore{Path: path}
			if err := store.Save(providerStoreFile{}); err != nil {
				t.Fatal(err)
			}
			doSave := save(path)
			if err := store.Save(providerStoreFile{MCPServers: want}); err != nil {
				t.Fatal(err)
			}
			if err := doSave(); err != nil {
				t.Fatal(err)
			}
			got, err := store.Load()
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got.MCPServers, want) {
				t.Errorf("MCPServers = %+v, want %+v", got.MCPServers, want)
			}
		})
	}
}
