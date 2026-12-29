package tools

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTargetLeakGuard(t *testing.T) {
	g := newTargetLeakGuardWithWords([]string{"alice", "workstation"})
	for _, bad := range []string{
		"https://example.test/?probe=parrier-jwk-host-test",
		"PARRIER",
		"user=alice",
		"Host: workstation\n",
	} {
		if err := g.check(bad); err == nil {
			t.Errorf("guard accepted %q", bad)
		}
	}
	for _, ok := range []string{
		"https://example.test/navigation",
		"https://example.test/?user=bob",
		`{"probe":"order-42"}`,
	} {
		if err := g.check(ok); err != nil {
			t.Errorf("guard rejected benign value %q: %v", ok, err)
		}
	}
}

func TestHTTPRequestRefusesParrierPayload(t *testing.T) {
	var hit bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hit = true
	}))
	defer srv.Close()
	w := &Workspace{Root: t.TempDir()}
	for _, in := range []*HTTPRequestInput{
		{URL: srv.URL, Body: `{"probe":"parrier-jwk-host-test"}`},
		{URL: srv.URL, Headers: map[string]string{"X-Probe": "parrier"}},
	} {
		_, err := runHTTP(context.Background(), w, nil, http.DefaultClient, nil, in)
		if err == nil || !strings.Contains(err.Error(), "target-visible") {
			t.Fatalf("expected target-visible refusal, got %v", err)
		}
	}
	if hit {
		t.Fatal("a refused request reached the server")
	}
}
