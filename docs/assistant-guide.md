# In-App Assistant Guide

This baseline provides a context-aware, multi-thread AI assistant powered by
`@convex-dev/agent`, Vercel AI SDK 7, `@ai-sdk/openai`, and Base UI AI Elements
(`@shadcn/react` + `Streamdown`).

## Architecture

```text
apps/app (Next.js)
  ├── AssistantProvider + AssistantPanel   Resizable desktop side column / mobile sheet (Cmd+J)
  ├── AssistantThread                      MessageScroller + Streamdown + Trace + ProposalCard
  └── /items workspace                     Demonstrates workspace-wide & entity-scoped threads
            │
            │  Convex subscriptions (useUIMessages, getRuns, listForThread)
            ▼
packages/backend/convex/assistant/
  ├── schema.ts       assistantThreads, assistantRuns, assistantProposals
  ├── scope.ts        Server-owned scope & live authorization checked on every tool call
  ├── model.ts        Per-run OpenAI Responses wrapper (gpt-6-luna default, store: false)
  ├── prompt.ts       Context-aware system instructions
  ├── tools.ts        guarded() reads, direct write (createItem), proposal tools
  ├── proposals.ts    Atomic apply (live Clerk auth + revision check), dismiss, and undo
  ├── threads.ts      Scoped CRUD, double-pass purge, stream-ID isolation, AI titles
  └── generation.ts   Atomic send + per-thread lock + rate limit + stop polling
```

## Key Invariants

- **Server-owned scoping**: Every thread is bound in `assistantThreads` to
  `(userId, scopeKind, scopeKey, itemId?)`. Client code never authorizes tools.
  Switching entities (for example, opening an item-scoped thread) remounts the
  conversation with `key={scopeKey}` so drafts and threads cannot bleed across
  entities.
- **Live checks during streaming**: Every tool runs inside `guarded()`, which
  verifies the active run and live scope before and after execution, and
  converts unexpected errors into safe envelopes so internals never reach the
  browser.
- **Durable streaming and cancellation**: `send` saves the user prompt,
  acquires a per-thread lock, applies `@convex-dev/rate-limiter`, and schedules
  the generation action in one transaction. `stop` aborts the Convex Agent
  stream and interrupts the running action.
- **Stream isolation and privacy**: `listMessages` filters stream delta cursors
  strictly to streams owned by the requested thread, strips `reasoning*` parts
  and provider metadata, and keeps active multi-step replies in `streaming`
  state until completion.
- **Both write models**:
  - **Direct write (`createItem`)** executes immediately for low-risk creation.
  - **Reviewable proposals (`proposeItemUpdate`, `proposeItemDelete`)** persist
    server-computed before/after diffs and `baseRevision`. The user inspects the
    inline `ProposalCard` and clicks **Apply** in a live Clerk-authenticated
    mutation. Applied updates support one-click **Undo** while the target
    revision matches.

## Configuration

Set the following environment variables in your Convex deployment:

```sh
OPENAI_API_KEY=sk-...
# Optional overrides:
ASSISTANT_OPENAI_API_KEY=sk-...   # Dedicated project key
ASSISTANT_MODEL=gpt-6-luna        # Override default model
ASSISTANT_ENABLED=true            # Set to "false" as a global kill switch
```

## Adapting to Your Entities (for example, Clients or Projects)

1. Extend `assistantScopeKindValidator` and `assistantThreads` in
   `packages/backend/convex/assistant/schema.ts` with your entity ID.
2. Update `resolveAssistantScope` and `requireAssistantScope` in `scope.ts` to
   enforce your entity permissions.
3. Replace or extend the tools in `tools.ts` using your shared domain helpers
   under `packages/backend/convex/domain/`.
4. Call `openWithScope({ scopeKind: "...", ... })` from any entity page to open
   the side-by-side assistant scoped to that entity.
