# Web dashboard (`parrier web`)

**Status:** in-progress
**Date:** 2026-12-26
**Owner:** ichioda
**Plan:** none, built directly from this document

## Why

The console runs on the machine that runs the scans, and it is one terminal.
An operator wants to run Parrier on one machine (the strong one, with Docker),
use it from another, and keep several engagements in order at once. A web
dashboard next to the console gives them that. The console stays.

## Goals

- `parrier web` serves a dashboard from the release binary, run as a
  long-lived compose service.
- One overview of every run (queued, running, paused, finished, dead) with
  target, mode, model, cost, findings by severity and pending approvals.
- Start several runs: target, instruction, scan mode, budget, max turns,
  full-auto on/off, stop-when-done.
- Follow a run live: agents, transcript (with streamed answers), tool calls,
  findings and leads, coverage, spend.
- Control a run started from the dashboard: pause, resume, seize, steer
  (with interrupt), stop a worker, extend a worker, approve or deny.
- Resume a dead run, and read or download the reports of a finished one.
- Reachable from another machine through a Cloudflare Tunnel started from the
  dashboard, an SSH tunnel or Tailscale.
- Password login in front of everything.
- Configure providers, models, prices, agent roles, proxies and engine
  settings in the browser, in the same files the console uses.
- A live 3D view of the runs and their agents, always next to a plain list.
- Reports rendered as MDX, without running code from them.
- Notifications in the dashboard and on Discord, Slack and Telegram.
- Usable on a phone-width screen for reading and approving.

## Non-goals

- Replacing or changing the console.
- Uploading target files. App targets are picked from the targets folder.
- User accounts, roles or multi-operator use. One operator, one password.
- TLS termination in Parrier. Cloudflare or Tailscale does it.
- Android device setup and picking. An `android://` target uses the
  configured `PARRIER_ANDROID_DEVICE`.
- Controlling a run that the console or CLI started.

## Anti-goals

- A web page the operator visits, or a target being tested, can start or
  steer a scan.
- Text from a target (responses, evidence, titles) runs as script in the
  operator's browser.
- A provider API key, proxy password or webhook reaches the browser, a log or an agent transcript.
- The engine, the event contract or a CLI run behaves differently because the
  dashboard exists.

## Constraints

- The dashboard is a second consumer of the event and control contract
  ([docs/EVENTS.md](../../EVENTS.md)), which does not change. The one engine
  change is the liveness heartbeat below.
- Execution stays Docker-only: nothing runs on the host but `docker compose`,
  and the web service reaches Docker only through `docker-proxy`.
- Same hardening as the `parrier` service: read-only root, no capabilities,
  `no-new-privileges`, targets mounted read-only.
- Tests are hermetic and never contact anything outside the machine.
- `make check` and `./parrier.sh dev` keep working on a machine without Node.

## Approaches

| Approach | Trade-off |
| --- | --- |
| A. `parrier web` in the same binary, frontend embedded | Most work, and two interfaces to maintain. Reuses the console's run control, one image, no engine change. |
| B. The console in a browser terminal (ttyd) | Almost no code. Same TUI in a tab: poor on a phone and no better at organising many runs. |
| C. A separate web app (a Next.js server) reading the runs folder | Free choice of stack. Still needs a control bridge to the engine, plus a second service and runtime. |

**Chosen:** A, because it solves remote use and many runs without a second runtime.
The frontend is Next.js, exported to static files, so there is no Node process
in the product.

## Design

### Packages

- `internal/launch` (new): what starting a run needs and the console already
  has. `Supervisor`, `RunConfig`, `ResolveTarget`, `TailEvents`
  (`internal/tui/supervisor.go`), the provider store
  (`internal/tui/providers_store.go`) and the config assembly in
  `runConfig` (`internal/tui/tui.go`). A move, not a rewrite: the console
  imports it and its tests keep passing.
- `internal/web` (new): HTTP server, run manager, login, settings,
  notifications, tunnel, embedded assets.
- `web/` (new): Next.js (static export), Kumo, GSAP, React Three Fiber and Tailwind
  source.
- `cmd/parrier/main.go`: `web` subcommand, next to `chat`.

### Run manager

- Holds one `Supervisor` per run it started, so it owns that child's stdin.
- At most `PARRIER_WEB_MAX_RUNS` (default 2) run at once. Further starts wait
  in a first-in, first-out queue. The queue is in memory: a service restart
  drops it, and the dashboard says so.
- Runs it did not start are listed from the runs folder and are read-only.
- Restarting the service kills its running children. They show as dead and
  can be resumed.

### Liveness heartbeat

`report.SweepLiveness` checks a process id, which means nothing across
containers, and a paused run or one waiting for approval writes no events.

- A live engine rewrites a heartbeat file in its run directory every few
  seconds, also while paused or waiting. It stops with the process.
- `engine.json` names the host that wrote it. On that host the process check
  decides; from any other host a heartbeat under 30 seconds old means live. So the dashboard, the console and the resume guard of
  `parrier --resume` (`internal/agent/run.go`) agree, across containers.
- A run is never resumed while its heartbeat is fresh. Runs written by an
  older release have none and keep today's behaviour.

### Resume

`Supervisor` only starts fresh runs today, so passing `--resume` is new code.

- For each run it starts, the dashboard saves the launch choices: full-auto,
  privacy masking, posture, instruction, provider profile id, the
  run's own model when it has one, role models.
  No API keys. They are stored in the `parrier-home` volume, not in the run
  directory, so nothing a run writes can change them.
- Resume shows them filled in and applies them.
- A run with no saved choices (console or CLI) gets the same form with the
  safest values preset: supervised and masking on.
- A missing provider profile stops the resume with a message. Another profile
  is never substituted silently.

### HTTP API

All under `/api`, JSON. Settings, notifications and the tunnel have their own
routes, listed in `internal/web/server.go`.

| Route | Does |
| --- | --- |
| `GET /api/runs` | Overview rows, including queued runs and pending approvals |
| `POST /api/runs` | Start (or queue) a run |
| `GET /api/runs/{name}/events` | Long poll: the `events.ndjson` lines after byte `offset`, waiting for new ones |
| `POST /api/runs/{name}/control` | One control command of EVENTS.md, passed to the child |
| `GET /api/runs/{name}/resume` | The saved or default launch choices |
| `POST /api/runs/{name}/resume` | Resume a dead run with the choices sent |
| `DELETE /api/runs/{name}/queue` | Remove a queued run |
| `GET /api/runs/{name}/files/{file}` | One report file, from a fixed list of names |
| `GET /api/targets` | App files in the targets folder |

Long polling, not server-sent events: Cloudflare quick tunnels
[do not support SSE](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

The browser builds a run's view from the raw events, so the server adds no
second event model. It reduces only what the overview needs (status, cost,
finding counts, pending decisions). Unknown event types are ignored.

### Screens

1. **Runs:** the live 3D view, then every run: those needing approval first,
   then running, queued, finished. A "New run" form.
2. **Run:** header (target, status, spend, controls), then open approvals across
   the full width. Beside the content, while the run is live: the agents, each
   with its fin and current command, and the findings. The content is in tabs:
   activity, findings, coverage and report. The activity is a conversation: what the agents say, the tasks the lead gives, the reports the
   workers hand in, findings, questions and the operator's own messages with
   whether they were read. The tool calls between them are one line that opens.
   "Full log" shows every event with the reasoning, and "Find" searches it. The
   message box picks the agent and can interrupt it. The report lists the full document
   and one page for each finding.
3. **Notifications:** what happened, with unread state.
4. **Settings:** models, roles, proxies, engine, notifications, remote access,
   password. Every model field is one searchable picker. It asks the provider for
   its models, also before a new provider is saved, and accepts an id that is not listed.
5. **Setup and login.**

### The 3D view

Small voxel fins in the style of the login picture: one in the row of every agent
at work on the run page, one with its name for every live run on the overview.

- a ripple is new work, and a paused run stands still;
- each role has its own shape and colour: the lead the fin of the mark, recon an
  anglerfish's lantern, exploit a sawfish's blade, validate a whale's tail,
  report a sailfish's sail, cleanup a crab's claw. Agents of one role differ in
  hue and in the side they face;
- amber, pulsing, means the operator has to answer;
- an agent that ends leaves the row and stays in the list.

Selecting a fin selects the agent. The same facts are in the agent list, so the
view is hidden from screen readers and dropped when WebGL is missing. With
reduced motion it draws still frames.

### Reports

Reports quote the target, so they are untrusted. Real MDX compiles to
JavaScript; here the MDX syntax tree is rendered directly:

- components from a fixed list, with plain string attributes only;
- expressions, imports, other JSX and raw HTML show as text;
- images are dropped and links open without a referrer;
- text that is not valid MDX renders as Markdown.

### Notifications

Raised when a run needs an approval, records a finding at or above a chosen
severity, finishes, or dies. Kept in the dashboard and sent to the enabled
channels. By default an external message holds no target data (kind, severity and
a link hint); the operator can turn details on. Webhooks must be `https` on the
service's own host.

### Visual direction

A dense, calm operator console for a security researcher.

- [Kumo](https://kumo-ui.com) components (Cloudflare's library on Base UI) with
  Tailwind. Its colour tokens are set to Parrier's palette in
  `web/app/globals.css`; pages use only those tokens.
- GSAP for motion: lines entering the activity, runs changing place, numbers
  counting, pages and approvals appearing. It is free to use but not open source
  ([licence](https://gsap.com/standard-license)).
- Geist for text, Geist Mono for numbers, ids and tool output. Self-hosted.
- Neutral surfaces, the strike red as the one accent. Severity colours carry
  meaning only and always come with a text label.
- Dark and light themes, following the system unless the operator picks one.
- One corner radius, one icon family (Phosphor). Outside the 3D view, motion
  only marks a state change. Reduced motion is respected.
- One card per section of a page, rows and dividers inside it, never a card in a
  card. Loading, empty and error states for
  every view. WCAG AA contrast.

### Access and safety

- The container listens on port 8787. Compose publishes it on
  `${PARRIER_WEB_BIND:-127.0.0.1}`.
- **Setup:** the first visit sets the password. It takes a one-time code that only
  the terminal and the service log show (since 2026-12-28; there was none before),
  and a dashboard opened as `localhost`. The `localhost` check alone trusts the
  `Host` header, which a client can forge and a proxy may rewrite.
  `parrier web reset-password` forgets the password and makes a new code.
- **Login:** the password is stored as PBKDF2-SHA256. Login returns an
  `HttpOnly`, `SameSite=Strict` session cookie, `Secure` over HTTPS. Sessions
  live in memory. Failed attempts are limited per client address and in total,
  counted before the password is hashed so that parallel guesses share the limit.
  Login also leaves a signed `parrier_device` cookie, which opens nothing: that
  browser has its own limit and ignores the total. A new password voids it.
- **Cloudflare Tunnel:** started from the settings page, and only once a password
  exists. A quick tunnel needs no account. A named tunnel takes a token and its
  public hostname. The dashboard runs `cloudflared` and stops it with itself.
- **SSH:** `ssh -L 8787:127.0.0.1:8787 user@host`.
- **Tailscale:** `tailscale serve 8787` on the host. The tailnet name goes in
  the allowed hosts.
- `Host` must be localhost, an IP address, the tunnel or an allowed name (DNS
  rebinding). Cross-origin state changes are refused.
- Stored secrets are write-only: the API returns a masked form. Changing a
  provider's address needs its key again, so a stolen session cannot send a
  saved key elsewhere. Listing models follows the same rule.
- Published loopback ports can be reachable from sandboxes through
  `host.docker.internal`. The login protects the API from them. No dashboard
  secret is in a child's environment.
- A strict `Content-Security-Policy` allows only the dashboard's own files;
  Next's inline scripts are allowed by hash.
- Run names in routes are single path segments, and report files are opened
  inside the run directory only (`os.Root`). To-do files are written by the
  sandbox: only regular files of up to 1 MiB are read, and never waited for.

### Shipping

- `docker-compose.yml`, the installers' compose file (`install/`), the
  Windows build (`packaging/windows`) and the launchers gain a `web` service
  and a `parrier web` command (`stop`, `logs`, `status`, `reset-password`). The
  service restarts after a crash, not after a reboot: `docker-proxy` does not either.
- The image build gets a Node stage that builds `web/`. The repository holds a
  placeholder page so `go build` works without Node.
- README, `docs/CONTAINER.md`, the configuration table and `docs/STATE.md`
  are updated.

## Left to the builder

- Component and styling details within the visual direction above.
- How the placeholder and built assets are wired into `go:embed`.
- Session lifetime and the exact cookie format.

## Verification

- Go tests with a fake child (`RunConfig.BinPath`): start, queue order,
  concurrency cap, each control command reaching stdin, event streaming and
  offsets, resume.
- Heartbeat tests with an injected clock and host: fresh, stale, missing.
- Resume tests: saved choices are applied, safest values without them, no key
  in the saved file.
- Security tests: no session, wrong `Host`, cross-origin, path traversal, login
  limits, local-only setup, no secret in any API response or child environment.
- Notification and tunnel tests against a local server and a fake binary.
- Frontend tests for the event reducer and for hostile report text.
- Manual check: two scans of the local lab at once, driven from a second
  machine through an SSH tunnel.

## Compatibility

Existing runs and commands keep working. Run directories gain a heartbeat
file. New optional settings:
`PARRIER_WEB_BIND`, `PARRIER_WEB_PORT`, `PARRIER_WEB_ALLOWED_HOSTS`,
`PARRIER_WEB_MAX_RUNS`.
