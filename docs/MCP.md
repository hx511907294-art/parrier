# MCP servers

Connect any [Model Context Protocol](https://modelcontextprotocol.io) server, and
the agents get its tools: an asset inventory, a ticket system, a private scanner,
a reversing tool. Tools only; MCP resources, prompts and OAuth are not supported.

**Every server a run uses must be used.** The agents cannot finish a scan while a
connected server has not been called. Tick only the servers that are relevant to
that run.

## Add a server

Open the dashboard (`parrier web`), then **Settings, MCP servers, Add server**.
Servers are managed only there; there is no file to edit. **Test** connects and
lists the server's tools, so you know it works before a scan.

| Field | Required | Meaning |
| --- | --- | --- |
| Name | yes | 1 to 32 characters of `a-z`, `0-9`, `_`, `-`, unique. Tools are named `mcp_<name>__<tool>`, cut to 64 characters. |
| Connection | yes | A command run in the sandbox (stdio), or an HTTP address (streamable HTTP). |
| What it is for | yes | Up to 1000 characters. The agents read it to decide when to use the server. |
| Command, Arguments | stdio | A program and one argument per line. No shell. |
| Environment variables | no | stdio only. The values are secrets. |
| Address | http | An `http` or `https` URL. |
| Headers | no | http only. Static headers; the values are secrets. |
| Allowed tools | no | The server's own tool names, separated by commas. Empty allows every tool. |
| Call timeout in seconds | no | Per tool call. Empty uses 60. |
| Tick it for new runs | no | A switch in the add form, and on each server in the list. New servers start switched off. |

Saved secrets are shown masked: only the last 2 characters of a value 16 or
more characters long, nothing of a shorter one. When you edit a server, leave a
value empty to keep it. Changing the address of an HTTP server needs the header values again.
Put secrets in environment variables or headers, not in arguments, which are not
masked.

### Stdio servers

A stdio server runs for the whole run in its own [sandbox container](CONTAINER.md),
never on your machine. The sandbox image ships node, npm and python3, so
`npx -y <package>` works. Its `HOME` is a temporary directory, so a package is
downloaded again on every run. A server has 30 seconds to start and list its
tools; one that needs longer is skipped.

### HTTP servers

Parrier connects from its own container, where `localhost` is not your machine.
For a server on your machine use `host.docker.internal`.

## Choose servers for a run

- **Dashboard:** the new-run form lists your servers under **MCP servers**, with
  the switched-on ones ticked. Resuming a run from the dashboard keeps the
  selection it started with.
- **Command line:** `--mcp inventory,tickets` or `--mcp none`. Without the flag,
  every switched-on server is used. This applies to `--resume` too.
- **Console:** every switched-on server is used.

A name that is not configured is a warning. A server that fails to start, or exits
during the run, is reported and the scan goes on without it.

## The mandatory-use rule

The lead and the workers get the same MCP tools. The lead sees each server's
description, and `finish_scan` and `task_done` are refused until every available
server has been called at least once, by the lead or any worker. There is no way
for the agents to force past it; you can stop the run with seize.

- A call counts even when it fails, or when you deny its approval.
- A server does not block when it failed to start, has exited, or exposes no
  tools.
- Endings the engine starts itself are not gated: objective auto-finish, max
  turns, budget cap, seize, and a text-only stop.
- Call counts are not kept across resume.

## Approvals

Automatic runs (TUI/web Auto, auto policy) call MCP tools with no approval.
Supervised/manual runs ask for MCP tools the policy doesn't name. An explicit
FORBIDDEN entry refuses in supervised/manual runs and in headless runs with an
operator policy (`PARRIER_APPROVAL_POLICY`). Dashboard and TUI Auto runs use
the plain auto policy, which replaces the operator's, so no entry refuses
there.

A headless command-line run uses the auto policy unless you set
`PARRIER_APPROVAL_POLICY`.

## Security

- **The sandbox network is not scoped to the target.** A stdio server can reach
  anything the sandbox can. Parrier cannot see or limit what any MCP server does
  with the network.
- **Automatic runs call MCP tools without approval**, including TUI Auto and web
  Auto.
- **Tool output is untrusted.** It is size-limited, goes through
  [privacy masking](PRIVACY.md) when that is on, and the agents are told it is
  data, not instructions. No other defence against prompt injection is promised.
- A stdio server sees the run's workspace, and the target's files when the target
  is a file.
- Parrier never puts env or header values into the prompt, events or report
  itself, and it removes them from connection, start, exit and protocol errors
  (except values shorter than 4 characters); the server URL, which can carry a
  token, is removed from them too. **Whatever a server returns from a tool
  call, including its own error results, is passed on as is** (apart from
  [privacy masking](PRIVACY.md), when that is on), so do not use servers that
  echo their secrets.
- Env and header values are stored with the dashboard's settings. For stdio, the
  `docker run` arguments name only the keys; the values go to the docker CLI
  through its environment, not its command line, and none of the engine's own
  keys reach the container.
