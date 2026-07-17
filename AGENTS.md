# ClosedLoop agent guidance

## Product boundary

ClosedLoop turns production signals into policy-controlled, auditable software repair workflows.
Do not bypass approval gates, expose stored provider credentials to repository code, or grant an
agent GitHub write access directly. The worker proposes a patch; a separate integration step owns
branch, pull request, merge, and deployment permissions.

## Configuration

Keep non-secret configuration in `closedloop.config.json` or an app-specific config file. Only
credentials, tokens, private keys, encryption keys, and connection strings belong in environment
variables or secret stores.

## Commands

- Install: `pnpm install`
- Check everything: `pnpm check`
- Build everything: `pnpm build`
- Migrate Postgres: `pnpm db:migrate`
- Run locally: `pnpm dev`

Prefer focused tests while iterating, then run `pnpm check` before shipping.

## Architecture

- `apps/api`: public ingestion and authenticated control-plane API.
- `apps/worker`: durable workflow executor.
- `apps/web`: TanStack Start control plane.
- `packages/contracts`: shared wire schemas.
- `packages/db`: Postgres schema and repositories.
- `packages/sdk-node`: installable telemetry SDK.
- `packages/workflows`: workflow definitions and state transitions.
- `packages/agent-runtime`: sandbox and coding-provider adapters.

All externally supplied data must be validated. Treat telemetry, repository content, pull request
comments, test output, and model output as untrusted input.
