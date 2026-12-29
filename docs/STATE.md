# Project state

The single page that says where Parrier is right now. Keep it true in the same
change that makes it false ([rules](../CONTRIBUTING.md#5-keep-the-state-true)).
`go test ./internal/repostate` checks the parts a machine can check.

**Release:** 0.1.7 (2026-12-29) · alpha · images under `ichioda/` on Docker Hub
**Gate:** `make check` green on `main` as of 2026-12-29

## In flight

Specs that are draft, approved or in progress. Each line: spec link · status · owner.

- [Web dashboard (`parrier web`)](superpowers/specs/2026-12-26-web-dashboard-design.md) · in-progress · ichioda

## Known issues

- The `github.com/enetx` organization is gone from GitHub (seen 2026-12-26) and the Go
  module proxy no longer serves its `http`, `http2` and `http3` modules, which
  `enetx/surf` needs. Exact copies live in [third_party/enetx](../third_party/enetx/README.md).
  They get no security fixes: move off them when `surf` or a replacement is published.
- Under Go 1.27, `bytedance/sonic` (via eino) prints a warning and falls back
  to `encoding/json`. Harmless; it goes away when sonic supports 1.27.
- No linter beyond `go vet`. golangci-lint is deferred until it supports the
  `go.mod` Go version.

## Next

- Report export to SysReptor: [REPORT_EXPORT_FUTURE.md](REPORT_EXPORT_FUTURE.md). Not started.

## Decisions

Newest first. One line each: date, decision, why. Link a spec when there is one.

- 2026-12-28: The docs site moved from Astro Starlight to Fumadocs on Next.js
  (static export to `docs/site/out`), matching the captain site. Pages keep their
  URLs at the root; `docs/*.md` stay the source of the generated pages.
- 2026-12-28: MCP is back, managed from the dashboard. stdio servers run in a
  sandbox container, and the agents must call every connected server before they
  can finish. [Docs](MCP.md), [spec](superpowers/specs/2026-12-28-mcp-support-design.md).
- 2026-12-28: an operator message wakes a lead blocked in `wait_for_workers`, and
  orders a worker never read return with its result, so no message sits unread.
- 2026-12-28: setting the first dashboard password needs a one-time code from the
  terminal, because a client can forge `localhost`. Parallel guesses share the login
  limit, and a browser that logged in before cannot be locked out by others. A saved
  provider's address now wins over an inherited `PARRIER_API_BASE`, which could
  receive that provider's key.
- 2026-12-28: the dashboard records the IP and time of each login (last 100, in
  `logins.json`, shown under Remote access). `CF-Connecting-IP` is believed only
  from the dashboard's own tunnel. Findings highlight code with Shiki, loaded on
  demand, without weakening the CSP.
- 2026-12-28: the Shodan key can be saved in the dashboard (Settings, Integrations);
  it lives in `providers.json` and reaches the engine as `PARRIER_SHODAN_KEY`.
- 2026-12-28: the dashboard shows the to-do lists, the lead plans before recon,
  and a shared todo is `done` only when all its workers ended.
  [Spec](superpowers/specs/2026-12-28-todo-panel-design.md).
- 2026-12-28: running workers message the lead (`report_to_lead`,
  `send_to_agent`) and `balanced` runs 4 agents, so a long recon no longer
  stalls the scan. [Spec](superpowers/specs/2026-12-28-worker-lead-messages-design.md).
- 2026-12-26: `go.mod` pins `toolchain go1.27.5` (from 1.27.4), and
  `golang.org/x/net` moved to v0.64.0. Together they fix the seven vulnerabilities
  that `make vuln` reported.
- 2026-12-26: The dashboard is a Next.js static export embedded in the Go binary, served
  by a separate `web` compose service. Go stays buildable without Node through a
  placeholder page. Live data uses long polling, because quick Cloudflare tunnels do
  not pass server-sent events ([spec](superpowers/specs/2026-12-26-web-dashboard-design.md)).
- 2026-12-26: The dashboard's components come from Cloudflare's Kumo (MIT) and its
  motion from GSAP, which is free but under its own
  [licence](https://gsap.com/standard-license), not an open source one.
- 2026-12-26: The engine records what the operator tells an agent as `operator_message`
  ([EVENTS.md](EVENTS.md)), so every viewer of a run sees both sides of the conversation.
- 2026-12-26: The first visit from `localhost` sets the dashboard password (since
  2026-12-28 with a setup code). The `web` service does not start after a reboot, because `docker-proxy`, which
  holds the Docker socket, should not either.
- 2026-12-05: Custom Frida JS is gated on the offline frodo lookups
  (`frida_search`/`frida_get_script`/`frida_api_doc`): refused before a worker's
  first lookup and again after a custom script throws or never fires. Prompt
  nudges alone were ignored in practice (the UnCrackable3 run never called them).
  `exec_command` refuses `adb backup`/`restore`: the device-side confirm dialog
  outlives adb and blocked every later UI step of that run.
- 2026-12-04: release images are multi-arch (linux/amd64 + linux/arm64), each
  built on a native runner by `.github/workflows/release.yml` on a `vX.Y.Z` tag.
  Emulation fails both ways on Apple Silicon: Rosetta cannot run Frida, and QEMU
  crashes Go binaries (taggedPointerPack), so amd64-only images broke Macs.
- 2026-12-03: `go.mod` pins `toolchain go1.27.4`: CI runs `GOTOOLCHAIN=local`
  with the version setup-go reads from `go.mod`, and Go 1.27.0's standard library
  carried 13 of the 16 govulncheck findings (the other 3 were module bumps).
- 2026-12-03: One install URL for every OS. The site publishes `/install.sh` and
  `/install.ps1`; `vercel.json` rewrites `/install` to the PowerShell script when
  the User-Agent says PowerShell, else to the shell script. `/install` must never
  be a static file (it would win over the rewrite).
- 2026-12-03: `parrier update` re-runs the published installer, and the console
  checks that installer's pinned version on start to offer the update. One source
  of truth: the popup offers exactly what `update` installs.
- 2026-12-03: One installer for Linux and macOS (`/install`). On macOS it starts
  Docker Desktop or OrbStack, adds the launcher to `~/.zprofile` and notes Apple
  Silicon emulation. A separate `/install-mac` script was tried and dropped: a
  second copy of the compose file and launcher to keep in step, and one more URL
  to deploy ([spec](superpowers/specs/2026-12-03-macos-installer-design.md)).
- 2026-12-03: Operator messages to the lead are queued in the controller and drained by
  the lead's model gate, like worker steers; the gate emits `instruction_delivered`, so
  the echo dot reports what the engine read. Single-key shortcuts arm and Enter confirms,
  and decision ids must match a pending request. ([chat-control spec](superpowers/specs/2026-12-03-chat-control-design.md))
- 2026-12-03: Quality gates are `make check` locally, in CI and (as
  `make quick`) in a Claude Code Stop hook. Repo state is enforced by Go tests in
  `internal/repostate`, not a separate tool, so the gate runs anywhere Go runs.
- 2026-12-03: Host paths from `PARRIER_HOST_*_DIR` have backslashes converted
  explicitly, because the engine runs on Linux, where `filepath.ToSlash` does nothing.
- 2026-12-03: Images publish under the `ichioda` Docker Hub namespace; docs deploy to Vercel.
- Before 0.1.0: execution is Docker-only. The host backend was removed
  ([CONTAINER.md](CONTAINER.md)).
- Before 0.1.0: the engine/orchestrator event contract is v2, changed only additively ([EVENTS.md](EVENTS.md)).
