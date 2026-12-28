package tools

import (
	"slices"
	"testing"
)

// A query term matches where a word starts: "rce" is not inside "source" and
// "sql" is not inside "nosql", while "upload" still finds "uploads".
func TestRankMatchesAtWordStart(t *testing.T) {
	root := t.TempDir()
	writeSkill(t, root, "v", "code_exec", "remote execution", "Covers RCE chains.")
	writeSkill(t, root, "v", "code_review", "reading source", "Enforce review of every resource.")
	writeSkill(t, root, "v", "relational", "sql injection", "BODY")
	writeSkill(t, root, "v", "document_store", "nosql injection", "BODY")
	writeSkill(t, root, "v", "file_handling", "file uploads", "BODY")
	catalog, err := LoadCatalog(root)
	if err != nil {
		t.Fatal(err)
	}
	for query, want := range map[string][]string{
		"rce":    {"code_exec"},
		"sql":    {"relational"},
		"upload": {"file_handling"},
	} {
		var got []string
		for _, h := range catalog.rankSkills([]string{query}) {
			got = append(got, h.name)
		}
		if !slices.Equal(got, want) {
			t.Errorf("%q: hits = %v, want %v", query, got, want)
		}
	}
}
