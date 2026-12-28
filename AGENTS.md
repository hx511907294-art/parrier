# Parrier: context for agents and new contributors

Read this first, then [docs/STATE.md](docs/STATE.md) for where the project is
right now. Rules for changes: [CONTRIBUTING.md](CONTRIBUTING.md).

## What this is

An autonomous black-box AI pentester written in Go. A lead agent plans,
worker agents run tests in disposable Docker sandboxes, and a finding is only
reported once it is reproduced. Users install published images; nothing runs
on the host except `docker compose`. Alpha, PolyForm Noncommercial license.

## Map

| Path | What lives there |
| --- | --- |
| `cmd/parrier` | The binary: console (TUI), dashboard, CLI and engine |
| `cmd/parrier-dockerproxy` | Allowlisting Docker API proxy, the only holder of the socket |
| `cmd/parrier-bench` | Offline scripted benchmark, regression gate |
| `internal/agent` | Lead loop, workers, lifecycle tools, approvals, resume |
| `internal/tools` | Tools the agents call (http, recon, sqlmap, frida, browser…) |
| `internal/sandbox` | The only execution boundary; `DefaultImage` holds the release version |
| `internal/config` | All settings and `PARRIER_*` variables |
| `internal/llm` | Model providers and pricing |
| `internal/launch` | Starts engine processes; saved providers, roles and settings (console and dashboard) |
| `internal/tui` | The console |
| `internal/web` | The dashboard's server: login, runs, settings, notifications, tunnel |
| `web/` | The dashboard's pages (Next.js), embedded in the binary by `make web` or the image build |
| `internal/events` | NDJSON event and control contract ([docs/EVENTS.md](docs/EVENTS.md)) |
| `internal/report` | Markdown, JSON and CSV reports |
| `internal/privacy` | Reversible masking of target data before it reaches the model |
| `internal/policy` | Target admission: bans and exemptions |
| `internal/android`, `frida`, `caido`, `proxy` | Android devices, Frida, Caido sidecar, proxy pool |
| `internal/mcpbridge` | Operator MCP servers ([docs/MCP.md](docs/MCP.md)) |
| `internal/repostate` | Tests that keep these docs, the specs and version pins honest |
| `skills/` | ~80 markdown playbooks loaded by the agents |
| `benchmarks/` | Fixtures and checked-in scoreboards for `make bench` |
| `docs/` | Design docs; `docs/site` is the Fumadocs (Next.js) site built from them |
| `docs/superpowers/` | Specs and plans for changes ([README](docs/superpowers/specs/README.md)) |
| `third_party/` | Exact copies of modules that are no longer published; never edit or format them |
| `install/`, `packaging/` | Installers and the Windows release build |

Deeper reading, as needed: [docs/RUNTIME.md](docs/RUNTIME.md) (how a scan
runs), [docs/CONTAINER.md](docs/CONTAINER.md) (isolation),
[docs/PRIVACY.md](docs/PRIVACY.md), [docs/TRANSCRIPT.md](docs/TRANSCRIPT.md)
(console rendering), [benchmarks/README.md](benchmarks/README.md).

## Commands

```bash
make check          # the full gate: the same thing CI runs. Must pass before a PR.
make quick          # format check, vet, build: seconds
make fmt            # fix formatting
make vuln           # govulncheck (CI runs it too)
./parrier.sh dev    # build the working tree and open the console
```

Dashboard: `cd web && npm ci && npm run dev`, with `go run ./cmd/parrier web` beside it.

Go version comes from `go.mod`. The docs site needs Node: `cd docs/site && npm ci && npm run build`.

## Hard rules

- Parrier attacks systems. Tests and benchmarks never contact anything
  outside the machine. `make bench-live` uses the local fixture only.
- Never commit run output, targets, keys or provider configs (`.gitignore`
  lists them).
- Tests are hermetic: no reliance on `$HOME`, `$TMPDIR` length, or tools
  installed on the host. Inject them (see `FridaOptions.HostVersion`).
- Edit `docs/*.md`, never the generated pages in `docs/site/content/docs/guides|reference` (the `.md` ones; the `.mdx` pages there are hand-written).
- `docs/EVENTS.md` is a contract: changes are additive within v2 or bump `schema_version`.
- Keep [docs/STATE.md](docs/STATE.md) true in the same change that makes it false.
