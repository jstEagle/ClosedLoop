# Roadmap

## Vertical slice

- Node SDK capture, batching, redaction, and retries.
- Event ingestion, idempotency, fingerprinting, and grouping.
- Issue inbox and detail UI.
- Manual repair workflow through deterministic sandbox/provider adapters.
- Audit timeline, manual merge gate, simulated PR/deployment, and verification.
- Railway API/worker/Postgres and Vercel web deployment.

## Production integrations

- GitHub App installation, signed webhooks, short-lived installation tokens, and expected-SHA merge.
- Isolated per-job sandbox with outbound proxy and artifact upload.
- Codex SDK/API-key and enterprise access-token adapter.
- Claude Agent SDK/API-key and workload-identity adapter.
- Cursor Cloud Agents v1 API adapter with SSE/polling.
- Deployment adapters for Railway, Vercel, and generic HTTP health/commit metadata.

## Broader observability

- Browser SDK and source-map processing.
- OpenTelemetry logs, traces, and span-to-error correlation.
- Release health, regression detection, ownership rules, and notification routing.
- Data retention controls, sampling, scrubbing rules, and artifact object storage.

## Adversarial staging lab

Staging test sessions receive synthetic identities and a strict target-host allowlist. Persona agents
explore assigned journeys, fuzz inputs, exercise accessibility and concurrency cases, and emit session-
tagged telemetry. ClosedLoop groups resulting failures into the same repair pipeline. The lab must never
receive production credentials or be able to navigate to a production origin.

## Autonomy expansion

Automation graduates from observe to PR to merge only with measured precision, rollback readiness,
repository-specific policy, independent review, and deployment correlation. Repeated failures, budget
exhaustion, stale heads, merge conflicts, or uncertain deployment state always escalate to a human.
