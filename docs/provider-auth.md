# Coding provider authentication

ClosedLoop does not broker consumer subscription sessions. Provider credentials are encrypted at
rest, resolved only for a specific run, removed after use, and never returned to the browser.

## Codex

Supported automation credentials:

- OpenAI Platform API key for `codex exec` or the Codex SDK.
- Codex access token for trusted Business or Enterprise automation.

`codex login --device-auth` is a useful user-managed flow on a private runner. It is not a public OAuth
contract for a SaaS callback, and ClosedLoop never uploads or asks for `~/.codex/auth.json`.

The isolated run uses `codex exec --json --sandbox workspace-write`; credentials are scoped to that
subprocess rather than the worker environment.

Official references: [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode),
[Codex SDK](https://learn.chatgpt.com/docs/codex-sdk), and
[access tokens](https://learn.chatgpt.com/docs/enterprise/access-tokens).

## Claude Code

Supported automation credentials:

- Anthropic API key.
- Approved enterprise cloud identity or workload identity federation.

Anthropic requires third-party Agent SDK products to use API authentication unless Anthropic has
explicitly approved claude.ai subscription login. ClosedLoop therefore does not expose "Sign in with
Claude" or collect `claude setup-token` output as a consumer login mechanism.

Official references: [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview),
[hosting](https://code.claude.com/docs/en/agent-sdk/hosting), and
[authentication](https://code.claude.com/docs/en/authentication).

## Cursor Cloud Agents

Supported automation credentials:

- Cursor API key for an individual MVP connection.
- Enterprise service-account key for production.

The v1 API is provider-hosted and currently uses SSE or polling; it does not expose v1 webhooks. A
Cursor agent has at most one active run. ClosedLoop sets `workOnCurrentBranch: false` and
`autoCreatePR: true`, never permits a default-branch push, and serializes follow-ups.

Official references: [Cloud Agent API](https://cursor.com/docs/cloud-agent/api/endpoints),
[API authentication](https://cursor.com/docs/api), and
[service accounts](https://cursor.com/docs/account/enterprise/service-accounts).

## Credential envelope

Provider connections store an encrypted envelope containing the credential and metadata. The master
encryption key lives only in the secret store. Database rows include credential type, provider,
owner, expiry, last validation, and rotation status, but logs and audit metadata contain only a stable
secret reference and digest.
