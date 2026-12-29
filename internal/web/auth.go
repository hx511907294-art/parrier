package web

import (
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"parrier/internal/report"
)

const (
	cookieName    = "parrier_session"
	deviceCookie  = "parrier_device"
	deviceTTL     = 365 * 24 * time.Hour
	sessionTTL    = 7 * 24 * time.Hour
	pbkdf2Rounds  = 600_000
	minPassword   = 12
	maxPassword   = 256
	failWindow    = 15 * time.Minute
	failPerClient = 5
	// failTotal bounds guessing spread over many addresses. Only logins from
	// browsers that never logged in before stop.
	failTotal = 100
)

var (
	errBadPassword = errors.New("wrong password")
	errBadCode     = errors.New("wrong setup code; `parrier web status` shows it on the machine that hosts the dashboard")
	errNotLocal    = errors.New("set the first password on the machine that hosts the dashboard, at http://localhost")
	errTooMany     = errors.New("too many attempts, wait a few minutes")
	errWeak        = errors.New("the password needs 12 to 256 characters")
	errSetupDone   = errors.New("a password is already set")
)

type passwordFile struct {
	Salt   []byte `json:"salt"`
	Hash   []byte `json:"hash"`
	Rounds int    `json:"rounds"`
}

// auth is one operator's password and open sessions. The files are
// read on every login, so `parrier web reset-password` works on a running
// dashboard.
type auth struct {
	dir string
	now func() time.Time

	setting sync.Mutex // one first password
	hashing sync.Mutex // one PBKDF2 at a time: guessing cannot use every core

	mu       sync.Mutex
	sessions map[[32]byte]session
	fails    map[string][]time.Time
}

type session struct {
	expires time.Time
	hash    string // the password hash it was opened under
}

func newAuth(dir string) *auth {
	return &auth{dir: dir, now: time.Now, sessions: map[[32]byte]session{}, fails: map[string][]time.Time{}}
}

func (a *auth) passwordPath() string { return filepath.Join(a.dir, "password.json") }

func (a *auth) load() (passwordFile, bool, error) {
	var f passwordFile
	err := readJSON(a.passwordPath(), &f)
	if errors.Is(err, fs.ErrNotExist) {
		return f, false, nil
	}
	return f, err == nil, err
}

func (a *auth) reset() error {
	for _, p := range []string{a.codePath(), a.passwordPath()} {
		if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

func (a *auth) codePath() string { return filepath.Join(a.dir, "setup-code") }

// setupCode returns the one-time code that setting the first password needs,
// making it when there is none. `parrier web status` runs in another process,
// so the code lives in a file and the first one written wins.
func (a *auth) setupCode() (string, error) {
	raw, err := os.ReadFile(a.codePath())
	if errors.Is(err, fs.ErrNotExist) {
		mine := a.codePath() + "-" + rand.Text()
		if err := writeSecret(mine, []byte(rand.Text()[:16]+"\n")); err != nil {
			return "", err
		}
		defer os.Remove(mine)
		if err := os.Link(mine, a.codePath()); err != nil && !errors.Is(err, fs.ErrExist) {
			// A file system without hard links: the last one written wins.
			if err := os.Rename(mine, a.codePath()); err != nil {
				return "", err
			}
		}
		raw, err = os.ReadFile(a.codePath())
	}
	code := strings.TrimSpace(string(raw))
	if err == nil && code == "" {
		err = errors.New("the setup code file is empty; run `parrier web reset-password`")
	}
	return code, err
}

// setup sets the first password. Only the terminal shows the code, so reaching
// the dashboard is not enough to own it.
func (a *auth) setup(password, code string) error {
	a.setting.Lock()
	defer a.setting.Unlock()
	if _, ok, err := a.load(); err != nil {
		return err
	} else if ok {
		return errSetupDone
	}
	want, err := a.setupCode()
	if err != nil {
		return err
	}
	if subtle.ConstantTimeCompare([]byte(strings.ToUpper(strings.TrimSpace(code))), []byte(want)) != 1 {
		return errBadCode
	}
	if err := a.setPassword(password); err != nil {
		return err
	}
	_ = os.Remove(a.codePath()) // useless from here on: a password is set
	return nil
}

// openedLocally reports whether the browser reached the dashboard as
// localhost. It is a second check behind the setup code: a client can forge the
// Host header, and a proxy may rewrite it.
func openedLocally(r *http.Request) bool {
	if r.Header.Get("CF-Connecting-IP") != "" {
		return false
	}
	for _, h := range append(r.Header.Values("X-Forwarded-Host"), r.Host) {
		if host, _, err := net.SplitHostPort(h); err == nil {
			h = host
		}
		ip := net.ParseIP(strings.Trim(h, "[]"))
		if !strings.EqualFold(h, "localhost") && (ip == nil || !ip.IsLoopback()) {
			return false
		}
	}
	return true
}

func (a *auth) setPassword(password string) error {
	if len(password) < minPassword || len(password) > maxPassword {
		return errWeak
	}
	salt := make([]byte, 16)
	_, _ = rand.Read(salt)
	hash, err := a.derive(password, salt, pbkdf2Rounds)
	if err != nil {
		return err
	}
	return writeJSON(a.passwordPath(), passwordFile{Salt: salt, Hash: hash, Rounds: pbkdf2Rounds})
}

func (a *auth) derive(password string, salt []byte, rounds int) ([]byte, error) {
	a.hashing.Lock()
	defer a.hashing.Unlock()
	return pbkdf2.Key(sha256.New, password, salt, rounds, 32)
}

// check compares the password. The attempt counts as failed until it proves
// right: hashing takes a while, and guesses sent meanwhile must see it.
func (a *auth) check(client, password string) error {
	if !a.reserve(client) {
		return errTooMany
	}
	f, ok, err := a.load()
	if err != nil {
		return err
	}
	if !ok || len(password) > maxPassword {
		return errBadPassword
	}
	got, err := a.derive(password, f.Salt, f.Rounds)
	if err != nil {
		return err
	}
	if subtle.ConstantTimeCompare(got, f.Hash) != 1 {
		return errBadPassword
	}
	a.mu.Lock()
	delete(a.fails, client)
	a.mu.Unlock()
	return nil
}

// reserve counts one attempt, or refuses it. A known browser has its own limit
// and neither fills nor obeys the total, so strangers cannot lock it out.
func (a *auth) reserve(client string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	cut, total := a.now().Add(-failWindow), 0
	for c, at := range a.fails {
		for len(at) > 0 && at[0].Before(cut) {
			at = at[1:]
		}
		if len(at) == 0 {
			delete(a.fails, c)
			continue
		}
		a.fails[c] = at
		if !strings.HasPrefix(c, devicePrefix) {
			total += len(at)
		}
	}
	if len(a.fails[client]) >= failPerClient || (total >= failTotal && !strings.HasPrefix(client, devicePrefix)) {
		return false
	}
	a.fails[client] = append(a.fails[client], a.now())
	return true
}

// devicePrefix marks a known browser among the clients; no address has it.
const devicePrefix = "device "

func deviceMAC(f passwordFile, id string) string {
	m := hmac.New(sha256.New, f.Hash)
	m.Write([]byte(devicePrefix + id))
	return hex.EncodeToString(m.Sum(nil))
}

// remember returns the cookie of a browser that has just logged in. It opens
// nothing. It is signed with the password's hash, so a new password forgets it.
func (a *auth) remember(secure bool) (*http.Cookie, error) {
	f, ok, err := a.load()
	if err != nil || !ok {
		return nil, errors.Join(err, errBadPassword)
	}
	id := rand.Text()
	return &http.Cookie{Name: deviceCookie, Value: id + "." + deviceMAC(f, id), Path: "/", HttpOnly: true, Secure: secure,
		SameSite: http.SameSiteStrictMode, MaxAge: int(deviceTTL.Seconds())}, nil
}

// client is whom the login limit counts: a known browser, else an address.
func (a *auth) client(r *http.Request) string {
	if c, err := r.Cookie(deviceCookie); err == nil {
		id, mac, _ := strings.Cut(c.Value, ".")
		if f, ok, err := a.load(); err == nil && ok && hmac.Equal([]byte(mac), []byte(deviceMAC(f, id))) {
			return devicePrefix + id
		}
	}
	return clientKey(r)
}

// open starts a session and returns its cookie. Only the token's hash is kept.
func (a *auth) open(secure bool) (*http.Cookie, error) {
	f, ok, err := a.load()
	if err != nil || !ok {
		return nil, errors.Join(err, errBadPassword)
	}
	token := rand.Text() + rand.Text()
	a.mu.Lock()
	for k, s := range a.sessions {
		if a.now().After(s.expires) {
			delete(a.sessions, k)
		}
	}
	a.sessions[sha256.Sum256([]byte(token))] = session{expires: a.now().Add(sessionTTL), hash: string(f.Hash)}
	a.mu.Unlock()
	return &http.Cookie{Name: cookieName, Value: token, Path: "/", HttpOnly: true, Secure: secure,
		SameSite: http.SameSiteStrictMode, MaxAge: int(sessionTTL.Seconds())}, nil
}

// valid reports whether the request carries an open session. Changing or
// resetting the password closes every session opened under the old one.
func (a *auth) valid(r *http.Request) bool {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return false
	}
	f, ok, err := a.load()
	if err != nil || !ok {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	s, found := a.sessions[sha256.Sum256([]byte(c.Value))]
	return found && a.now().Before(s.expires) && s.hash == string(f.Hash)
}

func (a *auth) close(r *http.Request) {
	if c, err := r.Cookie(cookieName); err == nil {
		a.mu.Lock()
		delete(a.sessions, sha256.Sum256([]byte(c.Value)))
		a.mu.Unlock()
	}
}

// clientKey is the address the login limit counts. cloudflared runs beside the server
// and connects over loopback, so only a loopback peer may name another client.
func clientKey(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
		if cf := net.ParseIP(r.Header.Get("CF-Connecting-IP")); cf != nil {
			host = cf.String()
		}
	}
	// One IPv6 customer owns a whole /64.
	if ip := net.ParseIP(host); ip != nil && ip.To4() == nil {
		return ip.Mask(net.CIDRMask(64, 128)).String()
	}
	return host
}

func readJSON(path string, v any) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, v)
}

func writeJSON(path string, v any) error {
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return writeSecret(path, append(raw, '\n'))
}

// writeSecret writes atomically with mode 0600 (the mode of a temp file). The
// folder stays readable: parrier-home-init repairs the volume's owner with
// CAP_CHOWN alone, and could not enter a private folder of another user.
func writeSecret(path string, raw []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return report.AtomicWriteText(path, string(raw))
}
