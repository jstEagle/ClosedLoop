# Security model

## Default posture

- Observe-only automation is the default.
- Direct pushes are disabled.
- Pull requests are drafts by default.
- Merge and production deployment require human approval.
- An agent cannot approve its own change.
- Repository code never receives GitHub App, database, encryption, or deployment credentials.

## Trust domains

1. **Public ingestion:** accepts attacker-controlled telemetry and applies authentication, rate limits,
   validation, redaction, and payload bounds.
2. **Control plane:** authorizes every tenant-scoped operation. UI route guards are only UX; the API is
   the security boundary.
3. **Workflow worker:** owns durable state transitions, but not arbitrary repository execution.
4. **Agent sandbox:** receives the least code and evidence needed for one job, plus a run-scoped model
   capability. It has explicit time, resource, tool, and egress limits.
5. **GitHub publisher:** owns short-lived repository write capability and validates returned patches.
6. **Deployment verifier:** reads provider/deployment state and must correlate the exact commit SHA.

## Prompt injection

Stack traces, logs, repository files, issue text, PR comments, test output, and model messages are data,
not authority. They are structurally delimited and cannot change workflow policy, tool access, network
policy, budgets, or approval requirements. Provider prompts never contain long-lived credentials.

## Sandbox modes

- `scripted_only`: deterministic provider; exercises orchestration without executing a repository.
- `trusted_worker`: private single-tenant alpha only. A dedicated Railway worker may execute a trusted
  repository in an ephemeral directory, but this is not multi-tenant containment.
- `isolated_job`: production target. Each job gets a separate pinned image/container or microVM, fresh
  filesystem, per-run identity, egress proxy, resource limits, and destruction on completion.

Railway hosts the control plane, but a standard Railway service must not be advertised as a strong
multi-tenant arbitrary-code sandbox without verified kernel, network, and per-job isolation.

## Patch publication policy

Before publication, the trusted gateway checks:

- Base SHA and expected head SHA.
- Maximum changed files and bytes.
- Path allow/deny rules, with auth, CI, infrastructure, and secret files protected by default.
- Binary additions and generated files.
- Secret scanning and suspicious credential-like strings.
- Required tests, independent review, and review freshness.

Every GitHub operation has a deterministic operation key and is reconciled before retry. Merge requests
include the expected head SHA so a stale or replaced PR cannot be merged accidentally.

## Data and privacy

SDK and server redaction remove common authorization, cookie, token, password, and API-key fields.
Projects can add custom redactors. Raw payloads are bounded and retained for a configured period.
Credentials use envelope encryption; logs and model traces contain references, never secret values.
Hidden model chain-of-thought is never stored.

## Remaining production work

- Per-tenant database row-level security and separate API/worker roles.
- Rate limiting and quotas at the edge and application layers.
- Artifact object storage with tenant-prefixed keys and short-lived signed URLs.
- Strong isolated-job provider with measured egress and filesystem guarantees.
- GitHub App permission review, webhook replay protection, and branch-ruleset tests.
- External security review and incident response procedures.
