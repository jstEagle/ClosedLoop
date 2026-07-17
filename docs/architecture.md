# Architecture

## System shape

```mermaid
flowchart LR
  SDK["Application + ClosedLoop SDK"] -->|"validated envelope"| API["Railway API"]
  API --> DB[("Railway Postgres")]
  DB --> WORKER["Railway workflow worker"]
  WORKER -->|"redacted issue bundle"| SANDBOX["Isolated agent job"]
  SANDBOX -->|"patch + test artifacts"| PUBLISHER["Trusted GitHub publisher"]
  PUBLISHER --> GH["GitHub PR + checks"]
  GH --> WORKER
  WORKER --> VERIFY["Deployment verifier"]
  VERIFY --> DB
  WEB["TanStack Start on Vercel"] -->|"authenticated control API"| API
```

Railway hosts the durable data plane: API, worker, Postgres, and eventually artifact storage. Vercel
hosts the dashboard. Agent execution is represented by a sandbox interface because a normal Railway
service is not, by itself, a safe arbitrary-code sandbox for unrelated tenants.

## Ingestion transaction

`POST /v1/envelopes` performs one database transaction:

1. Authenticate the project ingest key.
2. Validate, size-bound, and redact the event.
3. Insert the event idempotently by `(project_id, client_event_id)`.
4. Compute a versioned fingerprint from the explicit fingerprint or normalized exception and top
   in-application frames.
5. Upsert the grouped issue and occurrence counters.
6. If policy permits automatic work, create one active workflow and enqueue its first job.

The event, issue update, workflow, and job commit together. There is no gap where an issue exists but
its repair job was lost.

## Durable workflow

The `repair-v1` workflow contains these logical stages:

```text
intake -> diagnose -> reproduce -> implement -> regression test
       -> independent review -> security review -> open PR -> await checks
       -> human merge approval -> merge -> verify deployment -> resolve
```

Automation modes select a safe prefix:

- `observe`: intake, diagnosis, and reproduction only.
- `pull_request`: produce and validate a draft PR, but never merge it.
- `merge`: continue only through an explicit human approval gate, then verify the exact merged SHA.

Every transition is an event applied to a pure reducer. The worker persists the new workflow version,
append-only workflow event, audit entry, and next job atomically. Jobs are at-least-once, so external
operations use deterministic idempotency keys and reconciliation records.

## Queue semantics

Postgres jobs move through `ready`, `leased`, `succeeded`, and `dead` states. Workers claim ready or
expired jobs with `FOR UPDATE SKIP LOCKED`, maintain leases, and retry with bounded exponential
backoff. A worker crash makes a lease reclaimable; it does not create a second logical step or PR.

## Agent boundary

`CodingAgentProvider` normalizes Codex, Claude, Cursor, and deterministic test execution. It does not
own publishing. Codex and Claude return a patch artifact. Cursor's provider-hosted agent can create a
branch/PR, so it is constrained to a generated non-default branch and reconciled centrally.

The trusted publisher is the only component allowed to mint short-lived GitHub App installation
tokens. It validates base/head SHAs, patch size, forbidden paths, secret scans, required checks, and
review policy before any repository mutation.

## Deployment verification

A deployment is valid only when its provider metadata matches the expected merged commit SHA.
Verification combines an HTTP health target, required consecutive healthy samples, and a no-recurrence
window for the original issue fingerprint. An unmatched deployment is never marked verified.
