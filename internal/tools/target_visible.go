package tools

import (
	"errors"
	"net/http"
	"os"
	"os/user"
	"regexp"
	"strings"
)

// errTargetVisibleLeak is deliberately generic: the rejected value must not
// echo an operator name back into the transcript.
var errTargetVisibleLeak = errors.New("refusing target-visible value: it contains the product name or operator/machine identity; use a neutral fictional value instead")

// targetLeakGuard refuses model-supplied values that would carry Parrier
// branding or the operator's username/hostname to a target. It is a code
// boundary, not advice: every target-facing request and sandbox payload goes
// through CheckTargetVisible before dispatch.
type targetLeakGuard struct {
	terms []*regexp.Regexp
}

var genericOperatorIDs = map[string]bool{
	"root": true, "user": true, "admin": true, "test": true, "tester": true,
	"runner": true, "ci": true, "jenkins": true, "circleci": true, "codespace": true,
	"ubuntu": true, "vagrant": true, "docker": true, "node": true, "git": true,
	"parrier": true, "pentester": true, "sandbox": true, "nobody": true,
	"daemon": true, "www-data": true, "postgres": true, "mysql": true,
	"azureuser": true, "ec2-user": true, "buildkite": true, "localhost": true,
	"docker-desktop": true,
}

func newTargetLeakGuard() *targetLeakGuard {
	words := make([]string, 0, 8)
	seen := map[string]bool{}
	add := func(raw string) {
		raw = strings.TrimSpace(raw)
		if i := strings.LastIndexAny(raw, `\/`); i >= 0 {
			raw = raw[i+1:]
		}
		raw = strings.ToLower(raw)
		if len(raw) < 3 || genericOperatorIDs[raw] || seen[raw] {
			return
		}
		seen[raw] = true
		words = append(words, raw)
	}
	for _, k := range []string{"USERNAME", "USER", "LOGNAME"} {
		add(os.Getenv(k))
	}
	if u, err := user.Current(); err == nil {
		add(u.Username)
	}
	if h, err := os.Hostname(); err == nil {
		add(h)
		if i := strings.IndexByte(h, '.'); i > 0 {
			add(h[:i])
		}
	}
	return newTargetLeakGuardWithWords(words)
}

func newTargetLeakGuardWithWords(words []string) *targetLeakGuard {
	g := &targetLeakGuard{
		terms: []*regexp.Regexp{regexp.MustCompile(`(?i)parrier`)},
	}
	seen := map[string]bool{}
	for _, w := range words {
		w = strings.ToLower(strings.TrimSpace(w))
		if w == "" || seen[w] {
			continue
		}
		seen[w] = true
		g.terms = append(g.terms, regexp.MustCompile(`(?i)(^|[^a-z0-9])`+regexp.QuoteMeta(w)+`([^a-z0-9]|$)`))
	}
	return g
}

func (g *targetLeakGuard) check(values ...string) error {
	if g == nil {
		return nil
	}
	for _, value := range values {
		if value == "" {
			continue
		}
		for _, term := range g.terms {
			if term.MatchString(value) {
				return errTargetVisibleLeak
			}
		}
	}
	return nil
}

var targetVisibleGuard = newTargetLeakGuard()

// CheckTargetVisible refuses values that contain the product name Parrier or
// the operator's runtime username/hostname. Callers pass every model-supplied
// value that can cross to the target.
func CheckTargetVisible(values ...string) error {
	return targetVisibleGuard.check(values...)
}

// CheckTargetVisibleRequest applies CheckTargetVisible to a fully built
// request: URL, Host, header names/values and body. Identity headers must be
// merged before calling it.
func CheckTargetVisibleRequest(req *http.Request, body string) error {
	if req == nil {
		return CheckTargetVisible(body)
	}
	rawURL := ""
	if req.URL != nil {
		rawURL = req.URL.String()
	}
	values := []string{rawURL, req.Host, body}
	for k, vals := range req.Header {
		values = append(values, k)
		values = append(values, vals...)
	}
	return CheckTargetVisible(values...)
}

func checkTargetVisibleMap(m map[string]string) error {
	for k, v := range m {
		if err := CheckTargetVisible(k, v); err != nil {
			return err
		}
	}
	return nil
}
