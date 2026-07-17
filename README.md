# ClosedLoop

ClosedLoop is a policy-controlled maintenance plane for software. It turns production telemetry into
grouped issues, runs auditable diagnosis and repair workflows, publishes fixes through pull requests,
and verifies the deployed result.

The thesis is simple: once software is deployed, its feedback loop should remain active.

## What exists in this repository

- A Node telemetry SDK and versioned event contract.
- A Fastify ingestion and control-plane API.
- Postgres-backed issue grouping, audit history, and a durable leased job queue.
- A workflow engine with separate diagnosis, implementation, test, review, publication, approval,
  merge, and deployment-verification stages.
- Coding-provider adapters with an explicit sandbox boundary.
- A TanStack Start control plane deployed on Vercel.
- Railway deployment configuration for the API, worker, and Postgres.

ClosedLoop defaults to observe-only automation. Pull requests and merges require explicit project
policy, and production merge remains human-gated by default.

## Local development

Requirements: Node.js 22+, pnpm 11+, and Postgres 16+.

```bash
pnpm install
cp .env.example .env
pnpm db:migrate
pnpm dev
```

Non-secret behavior is configured in [`closedloop.config.json`](./closedloop.config.json). The
`.env` file is for secrets and connection credentials only.

Run the full verification suite with:

```bash
pnpm check
pnpm build
```

## Safety model

Telemetry, repository content, pull-request comments, test output, and model output are all
untrusted. Agents do not receive database credentials, deployment credentials, or GitHub merge
authority. A trusted publisher validates returned artifacts and performs policy-gated GitHub actions.

The initial `scripted_only` sandbox mode exercises the complete control loop without executing an
untrusted repository in the Railway worker. `trusted_worker` is a private single-tenant alpha mode;
strong multi-tenant execution requires an isolated job sandbox. See
[`docs/security.md`](./docs/security.md).

## Documentation

- [`docs/architecture.md`](./docs/architecture.md)
- [`docs/provider-auth.md`](./docs/provider-auth.md)
- [`docs/security.md`](./docs/security.md)
- [`docs/frontend-contract.md`](./docs/frontend-contract.md)
- [`docs/roadmap.md`](./docs/roadmap.md)

## Status

ClosedLoop is an early vertical slice, not a claim that arbitrary repositories can yet be repaired
without supervision. The system is designed so stronger sandboxes and provider integrations can be
added without weakening the workflow, credential, or publication boundaries.
