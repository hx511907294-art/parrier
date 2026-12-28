# Messages between running workers and the lead

**Status:** done
**Date:** 2026-12-28
**Owner:** Aaron Liu
**Plan:** none, the change is small enough to follow from this file

## Why

The lead waits for the whole recon run before it can act: `wait_for_workers`
only wakes when a worker ends. A long recon stalls the whole scan.

## Goals

- A running worker can send the lead an interim report (`report_to_lead`), and
  a waiting lead wakes on it.
- The lead can send a running worker a new order (`send_to_agent`), delivered
  at its next model call and marked as the lead's, not the operator's.
- The `balanced` posture runs 4 agents at once, up from 2.

## Non-goals

- Waking the lead automatically on `record_coverage` or `record_lead`.
- Worker-to-worker messages.
- Changing `PARRIER_PROVIDER_CONCURRENCY` (default 1).

## Anti-goals

- A lead order that reads as the operator's instruction.

## Constraints

No new event types. Both tools move text inside Parrier and send nothing to the
target. Privacy masking applies as to any tool.

## Approaches

| Approach | Trade-off |
| --- | --- |
| A. Explicit message tools | Depends on the model calling them |
| B. Wake the lead on every coverage or lead row | No model cooperation, but noisy and costly |
| C. Short recon rounds, prompt only | Almost no code, but not live |

**Chosen:** A, picked by the operator.

## Design

Interim reports join the registry's completion queue, so `wait_for_workers`
delivers them and `finish_scan` refuses while one is unread. Orders go through
the worker's inbox on a channel of their own, prefixed `[LEAD ORDER]`.

## Left to the builder

Prompt wording.

## Verification

Tests in `internal/agent/messages_test.go`, plus the posture test.

## Compatibility

`balanced` now allows 4 concurrent agents, so it can spend faster.
