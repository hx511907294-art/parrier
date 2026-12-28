# To-do panel in the dashboard, and an honest to-do list

**Status:** done
**Date:** 2026-12-28
**Owner:** Aaron Liu
**Plan:** none, the change is small

## Why

The dashboard shows no to-do list; only the console does. The lead also leaves
the list empty until recon completes, and a todo shared by several workers
turns `done` when the first one ends.

## Goals

- The dashboard shows the lead's and each worker's todos, live and after the run.
- The lead plans its tracks before it spawns the recon worker.
- A lead todo covered by several workers is `done` only when all of them ended
  well, `blocked` when all ended and one failed, and `in_progress` otherwise.

## Non-goals

- Editing todos from the dashboard.
- Refusing `finish_scan` over open todos.

## Anti-goals

- The dashboard reading any file outside the run directory.

## Constraints

No new event type: `docs/EVENTS.md` is untouched.

## Approaches

| Approach | Trade-off |
| --- | --- |
| A. An endpoint that reads `workspace/.todos` | No contract change; the page refetches when the event log moves |
| B. A todo event in the NDJSON log | Pushed to clients, but changes the contract and every producer of todos |

**Chosen:** A, because the files already are the source the console reads.

## Design

- `GET /api/runs/{name}/todos` returns `{"lists":[{"agent","items"}]}`, lead first.
- A "To-do" tab on the run page.
- `WorkerRegistry.EndTodo` computes the shared status.
- `internal/agent/prompt.go` and the seed query tell the lead to plan first.

## Left to the builder

Layout of the panel.

## Verification

Tests for the endpoint (including a symlink leaving the run), the shared
status and the prompt. The panel is checked in a browser against a fake run.

## Compatibility

None.
