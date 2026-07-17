# Frontend contract

`apps/web` is a TanStack Start control plane. It consumes only the authenticated HTTP API and the
client-safe contracts package; it must not import database, queue, worker, or provider internals.

Required product areas:

- Sign in and first-project onboarding.
- Project issue inbox with severity, status, occurrence count, environment, release, and recency.
- Issue detail with representative exception, stack frames, event history, and repair action.
- Workflow run detail with live step timeline, attempts, agent/provider, artifacts, failure state,
  cancel/retry actions, and merge approval.
- Integrations for GitHub and supported provider credential types.
- Project automation policy with explicit observe, pull-request, and merge modes.

Every data view must cover loading, empty, error, forbidden, and stale/reconnecting states. Destructive
or production-impacting actions require clear confirmation. Keyboard navigation, visible focus, semantic
landmarks, labels, and reduced-motion behavior are acceptance requirements.

Configuration that is safe for the browser belongs in `apps/web/closedloop.web.config.ts`. Secrets
remain server-side. Route guards improve navigation but every server call must still be authorized.

The expected local commands are `pnpm dev`, `pnpm test`, `pnpm typecheck`, and `pnpm build` from the
web package. Vercel uses the stable Nitro Vite plugin and the TanStack Start framework preset.
