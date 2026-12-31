# MCP Server and CLI Guide

This baseline implements one canonical architecture for exposing your Convex
backend through both a Bun CLI and the Model Context Protocol (local stdio and
hosted remote HTTP).

## Architecture

```text
@turbotemplate/cli-contracts   Single source of truth: scopes, Zod schemas, risk metadata
            │
            ├──▶ packages/backend/convex/gateway/
            │      ├── http.ts       POST /gateway/v1 + OAuth 2.1 broker endpoints
            │      ├── oauth.ts      PKCE S256, DCR, grants, rotating refresh replay guard
            │      ├── tokens.ts     Hashed personal API tokens (managed in /app/settings)
            │      └── proposals.ts  Prepare/get/apply/cancel with digests & revisions
            │
            ├──▶ packages/cli
            │      ├── main.ts       Commander CLI (JSON default, --format human, --fields)
            │      ├── mcp-server.ts Auto-registers enabled operations & bounded resources
            │      ├── mcp-stdio.ts  `mcp serve` over stdio
            │      └── mcp-hosted.ts Stateless Web Fetch HTTP handler (Node.js & Bun)
            │
            ├──▶ apps/web
            │      ├── app/api/mcp/route.ts
            │      └── app/.well-known/oauth-protected-resource/api/mcp/route.ts
            │
            └──▶ apps/app
                   ├── app/connect/page.tsx               OAuth 2.1 consent UI
                   └── components/mcp/connections-settings.tsx  Grants & API tokens
```

All business rules live in shared domain helpers (`packages/backend/convex/domain/`).
The web app, in-app assistant, and MCP/CLI gateway call the same helpers so
authorization and validation stay consistent.

## Authentication

Two canonical credential paths share one gateway (`POST /gateway/v1`):

1. **First-party OAuth 2.1 Broker** (for remote MCP hosts such as Claude Desktop,
   ChatGPT, or Codex, and for `login --browser`):
   - `GET /.well-known/oauth-authorization-server`
   - `POST /oauth/register` (Dynamic Client Registration for public PKCE clients)
   - `GET /oauth/authorize` → redirects to `/app/connect?request=<opaque>`
   - `POST /oauth/token` (authorization code + S256 PKCE, rotating refresh tokens
     with replay detection)
   - `POST /oauth/revoke`
   - Only SHA-256 token hashes are persisted in Convex.
2. **Personal API Tokens** (for CI, scripts, and direct CLI access):
   - Created and revoked in `/app/settings`.
   - Displayed once on creation; only the SHA-256 hash is stored in Convex.
   - Saved in the operating system credential store via `Bun.secrets`, or passed
     via `MCP_TOKEN` (or the uppercase project-prefixed `<PROJECT>_TOKEN`
     variable).

## Write Safety Patterns

The baseline demonstrates both write models on the sample `items` domain:

- **Direct write (`items.create`)**: validates input and creates a record in one call.
- **Reviewable proposal (`items.prepareChange` → `items.getProposal` → `items.applyChange`)**:
  checks `expectedRevision`, computes a deterministic preview and SHA-256
  `approvalDigest`, enforces idempotency keys, and checks the target revision
  atomically on apply. Deletions also require `confirm: true`.

## Environment Variables

Configure the Convex backend broker in `packages/backend` (Convex environment
variables):

- `MCP_API_TOKENS_ENABLED=true`
- `MCP_OAUTH_ENABLED=true`
- `MCP_OAUTH_WEBSITE_URL=https://your-domain.com` (bare origin hosting `/app/connect`)
- `MCP_OAUTH_RESOURCE=https://your-domain.com/api/mcp`
- `MCP_OAUTH_CLIENTS` (optional JSON array of pre-registered static PKCE clients)

Configure the hosted MCP endpoint in `apps/web`:

- `MCP_API_URL=https://your-deployment.convex.site`
- `MCP_OAUTH_ISSUER=https://your-deployment.convex.site` (defaults to `MCP_API_URL`)
- `MCP_RESOURCE_URL=https://your-domain.com/api/mcp`

## CLI Usage

Run the CLI directly with `bun packages/cli/src/main.ts` during development, or
build the standalone bundle and execute `packages/cli/bin/turbotemplate.js`.
Avoid `bun run --filter` for interactive or piped CLI commands because Bun's
workspace filter intercepts stdin and prefixes stdout lines.

```sh
# Authenticate with a personal API token via stdin
printf '%s' "$API_TOKEN" | bun packages/cli/src/main.ts --api-url https://your-deployment.convex.site login --token-stdin

# Or authenticate with browser OAuth 2.1 PKCE (defaults to read:profile read:items)
bun packages/cli/src/main.ts \
  --api-url https://your-deployment.convex.site \
  login --browser --resource https://your-domain.com/api/mcp

# Request write:items explicitly when running write or proposal commands
bun packages/cli/src/main.ts \
  --api-url https://your-deployment.convex.site \
  login --browser --resource https://your-domain.com/api/mcp \
  --scope read:profile read:items write:items

# Data commands output machine-readable JSON by default
bun packages/cli/src/main.ts status
bun packages/cli/src/main.ts items list --format human
bun packages/cli/src/main.ts items create --title "Launch checklist"
bun packages/cli/src/main.ts items list --fields items,hasMore

# Build the CLI bundle and run the local stdio MCP server
bun run --filter @turbotemplate/cli build
packages/cli/bin/turbotemplate.js mcp serve
```

## Extending for Your Domain

1. Add domain helpers in `packages/backend/convex/domain/`.
2. Add scopes and operations in `packages/cli-contracts/src/` and update the
   wire fixture:
   ```sh
   bun run --filter @turbotemplate/cli-contracts fixtures:update
   ```
3. Dispatch the new operations in `packages/backend/convex/gateway/http.ts`.
4. Add CLI subcommands in `packages/cli/src/main.ts`. MCP tools register
   automatically from the contract catalog.
