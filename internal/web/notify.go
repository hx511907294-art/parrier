package web

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"parrier/internal/events"
)

// Notice is one entry of the notification list.
type Notice struct {
	ID       int64  `json:"id"` // unix ms, made unique
	Kind     string `json:"kind"`
	Run      string `json:"run"`
	Title    string `json:"title"`
	Detail   string `json:"detail,omitempty"`
	Severity string `json:"severity,omitempty"`
	Read     bool   `json:"read"`
}

// Notice kinds.
const (
	kindApproval = "approval"
	kindFinding  = "finding"
	kindFinished = "finished"
	kindDied     = "died"
)

var noticeKinds = []string{kindApproval, kindFinding, kindFinished, kindDied}

const keepNotices = 200

var severityRank = map[string]int{"info": 0, "informational": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}

// NotifySettings are the external channels. The webhook addresses and the bot
// token are secrets: the API returns them masked.
type NotifySettings struct {
	Discord       string   `json:"discord"`
	Slack         string   `json:"slack"`
	TelegramToken string   `json:"telegram_token"`
	TelegramChat  string   `json:"telegram_chat"`
	Kinds         []string `json:"kinds"`
	MinSeverity   string   `json:"min_severity"`
	// Details adds the target and titles to external messages. Off by default:
	// they leave the machine.
	Details bool `json:"details"`
}

func defaultNotify() NotifySettings {
	return NotifySettings{Kinds: slices.Clone(noticeKinds), MinSeverity: "medium"}
}

var (
	telegramToken = regexp.MustCompile(`^[0-9]{5,20}:[A-Za-z0-9_-]{20,100}$`)
	telegramChat  = regexp.MustCompile(`^(-?[0-9]{1,20}|@[A-Za-z0-9_]{3,64})$`)
)

func (s NotifySettings) validate() error {
	hook := func(name, raw, path string, hosts ...string) error {
		if raw == "" {
			return nil
		}
		u, err := url.Parse(raw)
		if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" || !slices.Contains(hosts, u.Host) || !strings.HasPrefix(u.Path, path) {
			return fmt.Errorf("%s needs a webhook address like https://%s%s…", name, hosts[0], path)
		}
		return nil
	}
	if err := hook("Discord", s.Discord, "/api/webhooks/", "discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"); err != nil {
		return err
	}
	if err := hook("Slack", s.Slack, "/", "hooks.slack.com", "hooks.slack-gov.com"); err != nil {
		return err
	}
	if s.TelegramToken != "" && !telegramToken.MatchString(s.TelegramToken) {
		return errors.New("the Telegram bot token does not look right (123456:ABC…)")
	}
	if s.TelegramChat != "" && !telegramChat.MatchString(s.TelegramChat) {
		return errors.New("the Telegram chat must be a numeric id or an @channel name")
	}
	if (s.TelegramToken == "") != (s.TelegramChat == "") {
		return errors.New("telegram needs both a bot token and a chat id")
	}
	if _, ok := severityRank[s.MinSeverity]; !ok {
		return errors.New("unknown severity")
	}
	for _, k := range s.Kinds {
		if !slices.Contains(noticeKinds, k) {
			return errors.New("unknown notification kind")
		}
	}
	return nil
}

type notifier struct {
	dir    string
	client *http.Client
	// telegramBase is replaced by tests; the real one is Telegram's API.
	telegramBase string
	now          func() time.Time

	mu    sync.Mutex
	list  []Notice // newest last
	send  chan Notice
	fails map[string]string // channel -> last delivery error
}

func newNotifier(dir string) *notifier {
	n := &notifier{dir: dir, telegramBase: "https://api.telegram.org", now: time.Now, send: make(chan Notice, 100), fails: map[string]string{},
		// A webhook that redirects would carry the message to another host.
		client: &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	_ = readJSON(n.listPath(), &n.list)
	return n
}

func (n *notifier) listPath() string     { return filepath.Join(n.dir, "notifications.json") }
func (n *notifier) settingsPath() string { return filepath.Join(n.dir, "notify.json") }

func (n *notifier) settings() NotifySettings {
	s := defaultNotify()
	_ = readJSON(n.settingsPath(), &s)
	return s
}

// event turns a run event into a notice, or nothing. A nil event means the run
// died.
func (n *notifier) event(run string, r Row, e *events.Event) {
	target := r.Target
	if target == "" {
		target = run
	}
	switch {
	case e == nil:
		n.add(Notice{Kind: kindDied, Run: run, Title: "Run died", Detail: target})
	case e.Type == "decision_requested":
		n.add(Notice{Kind: kindApproval, Run: run, Title: "Approval needed", Detail: strings.TrimSpace(e.Agent + " " + e.Tool + " on " + target)})
	case e.Type == "finding_recorded":
		sev := strings.ToLower(e.Severity)
		if severityRank[sev] >= severityRank[n.settings().MinSeverity] {
			n.add(Notice{Kind: kindFinding, Run: run, Title: "New " + sev + " finding", Detail: e.Title + " on " + target, Severity: sev})
		}
	case e.Type == "run_finished":
		n.add(Notice{Kind: kindFinished, Run: run, Title: "Run finished: " + strings.ReplaceAll(e.Status, "_", " "), Detail: target})
	}
}

func (n *notifier) add(x Notice) {
	n.mu.Lock()
	x.ID = n.now().UnixMilli()
	if k := len(n.list); k > 0 && x.ID <= n.list[k-1].ID {
		x.ID = n.list[k-1].ID + 1
	}
	n.list = append(n.list, x)
	if extra := len(n.list) - keepNotices; extra > 0 {
		n.list = slices.Clone(n.list[extra:])
	}
	_ = writeJSON(n.listPath(), n.list)
	n.mu.Unlock()
	select {
	case n.send <- x:
	default: // a stuck channel must not stop the run watcher
	}
}

func (n *notifier) all() []Notice {
	n.mu.Lock()
	defer n.mu.Unlock()
	out := slices.Clone(n.list)
	slices.Reverse(out)
	if out == nil {
		out = []Notice{}
	}
	return out
}

// markRead marks one run's notices as read, or all of them for "".
func (n *notifier) markRead(run string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for i := range n.list {
		if run == "" || n.list[i].Run == run {
			n.list[i].Read = true
		}
	}
	_ = writeJSON(n.listPath(), n.list)
}

// deliver sends queued notices until ctx ends.
func (n *notifier) deliver(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case x := <-n.send:
			s := n.settings()
			if !slices.Contains(s.Kinds, x.Kind) {
				continue
			}
			for _, ch := range s.channels() {
				err := n.post(ctx, s, ch, message(x, s.Details))
				n.mu.Lock()
				delete(n.fails, ch)
				if err != nil {
					n.fails[ch] = err.Error()
				}
				n.mu.Unlock()
			}
		}
	}
}

func (s NotifySettings) channels() []string {
	var out []string
	if s.Discord != "" {
		out = append(out, "discord")
	}
	if s.Slack != "" {
		out = append(out, "slack")
	}
	if s.TelegramToken != "" {
		out = append(out, "telegram")
	}
	return out
}

func message(x Notice, details bool) string {
	text := "Parrier: " + x.Title
	if details {
		text += "\n" + x.Detail
	}
	if r := []rune(text); len(r) > 1500 {
		text = string(r[:1500]) + "…"
	}
	return text
}

// post sends plain text: titles can come from a target, so mentions, links and
// markup stay inert.
func (n *notifier) post(ctx context.Context, s NotifySettings, channel, text string) error {
	var to string
	var body map[string]any
	switch channel {
	case "discord":
		to, body = s.Discord, map[string]any{"content": discordEscape.Replace(text), "allowed_mentions": map[string]any{"parse": []string{}}, "flags": 4}
	case "slack":
		to = s.Slack
		body = map[string]any{"text": slackEscape.Replace(text), "mrkdwn": false, "unfurl_links": false}
	case "telegram":
		to = n.telegramBase + "/bot" + s.TelegramToken + "/sendMessage"
		body = map[string]any{"chat_id": s.TelegramChat, "text": text, "link_preview_options": map[string]any{"is_disabled": true}}
	default:
		return errors.New("unknown channel")
	}
	if to == "" {
		return errors.New("this channel is not set up")
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, to, bytes.NewReader(raw))
	if err != nil {
		return errors.New("the address is not valid")
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := n.client.Do(req)
	if err != nil {
		return fmt.Errorf("%s could not be reached", channel) // err holds the secret address
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("%s answered %d", channel, res.StatusCode)
	}
	return nil
}

var (
	slackEscape   = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
	discordEscape = strings.NewReplacer("\\", "\\\\", "*", "\\*", "_", "\\_", "`", "\\`", "~", "\\~", "|", "\\|", "[", "\\[", "<", "\\<", "@", "@\u200b")
)
