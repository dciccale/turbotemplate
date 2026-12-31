# turbotemplate

some notes:
https://www.arhamhumayun.com/blog/streamed-ai-response

This Turborepo workspace contains two Next.js apps and shared TypeScript packages, including optional baselines for a canonical MCP/CLI gateway and a context-aware in-app AI assistant.

## What's inside

- `apps/web` serves the public site, forwards `/app` requests to `APP_ORIGIN`, and (when MCP is enabled) hosts the stateless remote MCP endpoint at `/api/mcp`. The public pages work without Clerk or Convex credentials.
- `apps/app` serves the authenticated dashboard, sample items workspace, billing, OAuth consent (`/app/connect`), and settings under `/app`, plus the resizable side-by-side AI assistant panel (`Cmd+J` / `Ctrl+J`).
- `packages/ui` provides shadcn components, Base UI controls, Base UI AI Elements, theme tokens, and shared hooks.
- `packages/i18n` contains the English and Spanish catalogs and validation tools.
- `packages/backend` contains the Convex functions, shared domain helpers, OAuth 2.1 + gateway routes, Convex Agent assistant, and service integrations.
- `packages/emails` contains the transactional email templates and preview.
- `packages/cli-contracts` (optional `--with-mcp`) defines the canonical scopes, Zod operation contracts, and wire schema fixtures.
- `packages/cli` (optional `--with-mcp`) provides the Bun CLI, local stdio MCP server, and stateless hosted HTTP MCP handler.

## Creating a new project

Use `bin/create.sh` to scaffold a new repository. By default, it creates a lean project without the optional MCP/CLI or assistant modules:

```sh
./bin/create.sh my-app                   # Lean baseline
./bin/create.sh my-app --with-mcp        # Include canonical MCP server and CLI
./bin/create.sh my-app --with-assistant  # Include in-app context-aware assistant
./bin/create.sh my-app --all             # Include both optional features
```

## Guides

- [MCP Server and CLI Guide](docs/mcp-cli-guide.md): canonical contracts, OAuth 2.1 broker, personal API tokens, local stdio MCP, and remote HTTP MCP.
- [In-App Assistant Guide](docs/assistant-guide.md): `@convex-dev/agent`, Base UI AI Elements, scoped multi-thread state, direct writes, and reviewable proposals.
- [English and Spanish internationalization PRD](docs/i18n-prd.md): website routing, app preferences, authentication, billing, emails, and support in generated projects.

## Requirements

- Node.js 26 LTS (see `engines.node` in `package.json` for all supported versions)
- Bun (repo is configured with `packageManager: bun@1.5.0`)

## Install

```sh
bun install
```

## Develop

Run both apps with Turborepo:

```sh
bun run dev
```

To run a single app:

```sh
bunx turbo run dev --filter=web
bunx turbo run dev --filter=app
```

Local defaults (when both are running):

- Web: http://localhost:3000
- App: http://localhost:3001/app

The `web` app rewrites `/app` traffic to the app origin. Set `APP_ORIGIN` so links resolve correctly:

```sh
# from apps/web
APP_ORIGIN=http://localhost:3001
```

## Build

Build everything:

```sh
bun run build
```

Build a single target:

```sh
bunx turbo run build --filter=web
bunx turbo run build --filter=app
```

## Linting and formatting (Biome)

Run these commands at the root to check or format the workspace, including the shared UI package.

```sh
bun run lint
bun run format
```

## Type checking

```sh
bun run check-types
```

## Using the shared UI package

Both apps import [the same theme](packages/ui/src/styles/globals.css). Change the light and dark values there. Use `brand` for accents, `brand-ink` for small colored text, and `primary` for high-contrast actions. Set status colors with `success`, `warning`, `info`, or `destructive`. Keep page-specific layout in the app.

[The shadcn configuration](packages/ui/components.json) uses the Base UI Nova style. Use the Base UI `render` prop to compose interactive controls. Use `buttonVariants` on links so each link has a single focus target.

```tsx
import { Button, buttonVariants } from "@turbotemplate/ui/components/ui/button";
import { SheetTrigger } from "@turbotemplate/ui/components/ui/sheet";

// Inside a Sheet
<SheetTrigger render={<Button variant="outline" />}>{label}</SheetTrigger>

// For navigation
<a className={buttonVariants({size: "lg"})} href={href}>{label}</a>
```

Keep translated labels in the apps. Pass labels to controls such as `SheetContent` and `SidebarProvider` when you customize or regenerate components.

## Browser tests

Install Chromium once. Then run the public site tests from the root with port 3210 available. Turborepo builds the site and Playwright starts and stops its production server.

```sh
bunx playwright install --only-shell chromium
APP_ORIGIN=http://localhost:3001 bunx turbo run test:browser --filter=web
```

The tests cover cache headers, keyboard language selection, mobile navigation, theme persistence, the FAQ, and copying the setup commands.

### Visual regression tests

The public browser suite compares the homepage and logo strip with [reviewed screenshots](apps/web/browser/screenshots). It checks light mode in English on desktop, dark mode in Spanish on mobile, and the logo layout at 320 and 768 pixels. Inspect failures in `apps/web/.next/playwright` or download the `visual-differences` artifact from CI.

Chromium renders text differently on macOS and Linux. The update command writes only the current platform’s screenshots. After an intentional design change, update and review both sets. CI uses Linux.

```sh
APP_ORIGIN=http://localhost:3001 bunx turbo run build --filter=web
bun run --filter web test:browser visual.pw.ts --update-snapshots
```

### Signed-in browser test

Use an existing account in your Clerk development instance and a working Convex deployment. Configure the app as described in [the app setup](apps/app/.env.example). Set `E2E_CLERK_USER_EMAIL` in your shell or in `apps/app/.env.local`. Run these commands from the root with port 3211 available.

```sh
bun run --filter app build
bun run --filter app test:auth
```

This optional test uses Clerk's test helper to create a session. It checks the signed-out redirect, dashboard, settings, invoices, and session persistence. It signs out of the test browser when done. The test does not change account settings or subscriptions. It runs separately from CI and disables browser recordings. The billing component tests simulate Stripe actions, including immediate cancellation.

## Multi‑zone routing

- `apps/app` has `basePath: "/app"`.
- `apps/web` rewrites `/app` and `/app/:path*` to `APP_ORIGIN`.

For local development set `APP_ORIGIN=http://localhost:3001` in `apps/web` when both apps run.

## Turborepo basics

- Cache-aware tasks live in `turbo.json`.
- Use `--filter` to scope tasks, e.g. `--filter=web` or `--filter=app`.

Useful docs: tasks, caching, filters, and configuration at the Turborepo site.

## Transactional email

Set email variables in the Convex deployment. The [backend environment example](packages/backend/.env.example) lists the settings for each provider.

Plunk is the default. Set `PLUNK_FROM_EMAIL` to a verified email address without a display name. Test mode records messages in Convex without sending them. To send live mail, set `PLUNK_API_KEY` and set `PLUNK_TEST_MODE=false`. For delivery events, set `PLUNK_WEBHOOK_SECRET` and configure Plunk workflows to post to `/plunk-webhook` with that secret as a bearer token.

To use Resend, set `EMAIL_DELIVERY_PROVIDER=resend`, `RESEND_API_KEY`, and `RESEND_FROM_EMAIL`. Resend test mode accepts only Resend test recipients. Set `RESEND_TEST_MODE=false` to send to real recipients. Resend sends through its API and reports delivery status in its dashboard.

Before upgrading a deployment that uses the old Resend component, drain its email queue. The new deployment uses `/plunk-webhook` in place of `/resend-webhook`. Remove the old Resend webhook after pending events have arrived.

When a caller can retry the welcome email action, pass the same `idempotencyKey` for the same event. Resolve uncertain sends before switching providers for a retry.

## English and Spanish

Both apps share typed catalogs in `packages/i18n`. Public Spanish pages use `/es`. Account pages keep `/app` paths and save the selected language in account settings.

See [the translation guide](docs/i18n-guide.md) for message, route, locale, email, and template changes. See [vendor release checks](docs/i18n-vendors.md) before announcing bilingual support.

```sh
bun run check-i18n
bun run test
bun run check-template
```

Direct dependencies were checked against the npm registry on 19 December 2026. Next.js 16.5.3 has a small tracked patch to preserve response `Vary` headers. See the translation guide before upgrading Next.js.
