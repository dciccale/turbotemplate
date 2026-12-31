import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

function readArg(flag: string): string {
  const index = process.argv.indexOf(flag);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Missing required argument: ${flag}`);
  return value;
}

const target = readArg("--target");
const project = readArg("--project");
const withMcp = readArg("--mcp") === "true";
const withAssistant = readArg("--assistant") === "true";
const withItems = withMcp || withAssistant;
const withRateLimiter = withMcp || withAssistant;

async function removePath(relativePath: string) {
  await rm(join(target, relativePath), { recursive: true, force: true });
}

async function editJson(
  relativePath: string,
  transform: (value: Record<string, unknown>) => void,
) {
  const fullPath = join(target, relativePath);
  const parsed = JSON.parse(await readFile(fullPath, "utf8")) as Record<
    string,
    unknown
  >;
  transform(parsed);
  await writeFile(fullPath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
}

function deleteKeys(
  obj: unknown,
  keys: readonly string[],
): Record<string, unknown> | undefined {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return undefined;
  const record = obj as Record<string, unknown>;
  for (const key of keys) delete record[key];
  return record;
}

if (!withMcp) {
  for (const path of [
    "packages/cli",
    "packages/cli-contracts",
    "packages/backend/convex/gateway",
    "apps/web/lib/mcp-route.ts",
    "apps/web/app/api/mcp",
    "apps/web/app/.well-known/oauth-protected-resource",
    "apps/app/app/connect",
    "apps/app/components/mcp",
    "docs/mcp-cli-guide.md",
  ]) {
    await removePath(path);
  }

  await writeFile(
    join(target, "apps/app/components/features/settings-mcp-slot.tsx"),
    `"use client";

export function SettingsMcpSlot() {
  return null;
}
`,
    "utf8",
  );

  await editJson("apps/web/package.json", (pkg) => {
    deleteKeys(pkg.dependencies, [`@${project}/cli`]);
  });

  await writeFile(
    join(target, "apps/web/next.config.ts"),
    `import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  transpilePackages: ["@${project}/i18n", "@${project}/ui"],
  async headers() {
    return [
      {
        source: "/",
        headers: [
          { key: "Vary", value: "Accept-Language, Cookie" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
    ];
  },
  async rewrites() {
    const APP_ORIGIN = process.env.APP_ORIGIN ?? "";
    return [
      // Rewrite app routes - following Vercel Multi Zones guide pattern
      { source: "/app", destination: \`\${APP_ORIGIN}/app\` },
      { source: "/app/:path*", destination: \`\${APP_ORIGIN}/app/:path*\` },
    ];
  },
};

export default createNextIntlPlugin()(nextConfig);
`,
    "utf8",
  );
}

if (!withAssistant) {
  for (const path of [
    "packages/backend/convex/assistant",
    "apps/app/components/assistant",
    "apps/app/tests/assistant-mapping.test.ts",
    "apps/app/tests/assistant-provider.test.tsx",
    "docs/assistant-guide.md",
    "packages/ui/src/components/ui/collapsible.tsx",
    "packages/ui/src/components/ui/spinner.tsx",
    "packages/ui/src/components/ui/input-group.tsx",
    "packages/ui/src/components/ui/message.tsx",
    "packages/ui/src/components/ui/bubble.tsx",
    "packages/ui/src/components/ui/message-scroller.tsx",
    "packages/ui/src/components/ui/trace.tsx",
  ]) {
    await removePath(path);
  }

  await writeFile(
    join(target, "apps/app/components/features/app-shell-assistant-slot.tsx"),
    `"use client";

import type { ReactNode } from "react";

export function AssistantShellWrapper({
  children,
}: {
  viewLabel: string;
  children: ReactNode;
}) {
  return <>{children}</>;
}

export function AssistantHeaderSlot() {
  return null;
}

export function AssistantPanelSlot() {
  return null;
}

export function useOptionalAssistantScopeOpener():
  | ((scope: { scopeKind: "item"; itemId: string; label: string }) => void)
  | undefined {
  return undefined;
}
`,
    "utf8",
  );

  await editJson("packages/ui/package.json", (pkg) => {
    deleteKeys(pkg.dependencies, ["@shadcn/react"]);
  });

  await editJson("apps/app/package.json", (pkg) => {
    deleteKeys(pkg.dependencies, ["@convex-dev/agent"]);
  });
}

if (!withItems) {
  for (const path of [
    "packages/backend/convex/domain",
    "packages/backend/convex/items.ts",
    "packages/backend/convex/items.test.ts",
    "apps/app/app/items",
    "apps/app/components/items",
  ]) {
    await removePath(path);
  }

  await writeFile(
    join(target, "apps/app/components/features/nav-feature-links.ts"),
    `import type { ComponentType } from "react";

export const optionalNavPages: readonly (readonly [
  "dashboard" | "billing" | "settings",
  string,
  ComponentType,
])[] = [];
`,
    "utf8",
  );
}

// Prune backend package.json dependencies for unselected features.
await editJson("packages/backend/package.json", (pkg) => {
  const drop: string[] = [];
  if (!withMcp) drop.push(`@${project}/cli-contracts`);
  if (!withAssistant) drop.push("@convex-dev/agent");
  if (!withRateLimiter) drop.push("@convex-dev/rate-limiter");
  deleteKeys(pkg.dependencies, drop);
});

// Rewrite backend convex.config.ts cleanly.
{
  const imports = [
    'import plunk from "@clipin/convex-plunk/convex.config.js";',
    ...(withAssistant
      ? ['import agent from "@convex-dev/agent/convex.config";']
      : []),
    ...(withRateLimiter
      ? ['import rateLimiter from "@convex-dev/rate-limiter/convex.config";']
      : []),
    'import stripe from "@convex-dev/stripe/convex.config.js";',
    'import { defineApp } from "convex/server";',
    ...(withMcp || withAssistant ? ['import { v } from "convex/values";'] : []),
  ];

  const envEntries: string[] = [];
  if (withAssistant) {
    envEntries.push(
      "    ASSISTANT_ENABLED: v.optional(v.string()),",
      "    ASSISTANT_MODEL: v.optional(v.string()),",
      "    ASSISTANT_OPENAI_API_KEY: v.optional(v.string()),",
      "    OPENAI_API_KEY: v.optional(v.string()),",
    );
  }
  if (withMcp) {
    envEntries.push(
      "    MCP_OAUTH_ENABLED: v.optional(v.string()),",
      "    MCP_OAUTH_WEBSITE_URL: v.optional(v.string()),",
      "    MCP_OAUTH_RESOURCE: v.optional(v.string()),",
      "    MCP_OAUTH_CLIENTS: v.optional(v.string()),",
      "    MCP_API_TOKENS_ENABLED: v.optional(v.string()),",
    );
  }

  const defineCall =
    envEntries.length > 0
      ? `const app = defineApp({\n  env: {\n${envEntries.join("\n")}\n  },\n});`
      : "const app = defineApp();";

  const uses = [
    "app.use(plunk);",
    "app.use(stripe);",
    ...(withRateLimiter ? ["app.use(rateLimiter);"] : []),
    ...(withAssistant ? ["app.use(agent);"] : []),
  ];

  await writeFile(
    join(target, "packages/backend/convex/convex.config.ts"),
    `${imports.join("\n")}\n\n${defineCall}\n${uses.join("\n")}\n\nexport default app;\n`,
    "utf8",
  );
}

// Rewrite backend schema.ts cleanly.
{
  const imports = [
    'import { defineSchema, defineTable } from "convex/server";',
    'import { v } from "convex/values";',
    ...(withAssistant
      ? ['import { assistantTables } from "./assistant/schema";']
      : []),
    ...(withItems
      ? ['import { itemsTables } from "./domain/itemsSchema";']
      : []),
    ...(withMcp ? ['import { gatewayTables } from "./gateway/schema";'] : []),
    'import { localeValidator } from "./validators";',
  ];
  const spreads = [
    ...(withItems ? ["  ...itemsTables,"] : []),
    ...(withMcp ? ["  ...gatewayTables,"] : []),
    ...(withAssistant ? ["  ...assistantTables,"] : []),
  ];
  const spreadBlock = spreads.length > 0 ? `\n${spreads.join("\n")}` : "";
  await writeFile(
    join(target, "packages/backend/convex/schema.ts"),
    `${imports.join("\n")}\n\n// All ownership is enforced via Clerk user id (identity.subject)\nexport default defineSchema({\n  settings: defineTable({\n    userId: v.string(),\n    theme: v.union(v.literal("dark"), v.literal("light"), v.literal("system")),\n    locale: v.optional(localeValidator),\n    updatedAt: v.number(),\n  }).index("by_userId", ["userId"]),${spreadBlock}\n});\n`,
    "utf8",
  );
}

// Rewrite backend http.ts cleanly.
if (!withMcp) {
  await writeFile(
    join(target, "packages/backend/convex/http.ts"),
    `import { registerRoutes } from "@convex-dev/stripe";
import { httpRouter } from "convex/server";
import { components } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { plunk } from "./plunk";

const http = httpRouter();

http.route({
  path: "/plunk-webhook",
  method: "POST",
  handler: httpAction((ctx, request) => plunk.handleWebhook(ctx, request)),
});

// Register Stripe webhook handler at /stripe/webhook
registerRoutes(http, components.stripe, {
  webhookPath: "/stripe/webhook",
});

export default http;
`,
    "utf8",
  );
}

// Update generated Convex API & Env type bindings offline so generated projects typecheck without a deployment.
{
  const modules: Array<[string, string]> = [
    ...(withAssistant
      ? ([
          ["assistant_generation", "assistant/generation"],
          ["assistant_model", "assistant/model"],
          ["assistant_prompt", "assistant/prompt"],
          ["assistant_proposals", "assistant/proposals"],
          ["assistant_scope", "assistant/scope"],
          ["assistant_threads", "assistant/threads"],
          ["assistant_tools", "assistant/tools"],
        ] as Array<[string, string]>)
      : []),
    ["billingLocale", "billingLocale"],
    ...(withItems
      ? ([
          ["domain_items", "domain/items"],
          ["domain_itemsSchema", "domain/itemsSchema"],
        ] as Array<[string, string]>)
      : []),
    ["emailsNode", "emailsNode"],
    ...(withMcp
      ? ([
          ["gateway_crypto", "gateway/crypto"],
          ["gateway_dispatch", "gateway/dispatch"],
          ["gateway_http", "gateway/http"],
          ["gateway_oauth", "gateway/oauth"],
          ["gateway_policy", "gateway/policy"],
          ["gateway_proposals", "gateway/proposals"],
          ["gateway_tokens", "gateway/tokens"],
        ] as Array<[string, string]>)
      : []),
    ["http", "http"],
    ...(withItems ? ([["items", "items"]] as Array<[string, string]>) : []),
    ["plunk", "plunk"],
    ["settings", "settings"],
    ["stripe", "stripe"],
    ["validators", "validators"],
  ];

  const importLines = modules
    .map(([ident, mod]) => `import type * as ${ident} from "../${mod}.js";`)
    .join("\n");
  const mapLines = modules
    .map(([ident, mod]) =>
      mod.includes("/")
        ? `  "${mod}": typeof ${ident};`
        : `  ${mod}: typeof ${ident};`,
    )
    .join("\n");
  const componentLines = [
    '  plunk: import("@clipin/convex-plunk/_generated/component.js").ComponentApi<"plunk">;',
    '  stripe: import("@convex-dev/stripe/_generated/component.js").ComponentApi<"stripe">;',
    ...(withRateLimiter
      ? [
          '  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;',
        ]
      : []),
    ...(withAssistant
      ? [
          '  agent: import("@convex-dev/agent/_generated/component.js").ComponentApi<"agent">;',
        ]
      : []),
  ].join("\n");

  await writeFile(
    join(target, "packages/backend/convex/_generated/api.d.ts"),
    `/* eslint-disable */
/**
 * Generated \`api\` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run \`npx convex dev\`.
 * @module
 */

${importLines}

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
${mapLines}
}>;

export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
${componentLines}
};
`,
    "utf8",
  );

  const serverDtsPath = join(
    target,
    "packages/backend/convex/_generated/server.d.ts",
  );
  const serverDts = await readFile(serverDtsPath, "utf8");
  const envTypeLines = [
    "  readonly CONVEX_CLOUD_URL: string;",
    "  readonly CONVEX_SITE_URL: string;",
    ...(withAssistant
      ? [
          "  readonly ASSISTANT_ENABLED: string | undefined;",
          "  readonly ASSISTANT_MODEL: string | undefined;",
          "  readonly ASSISTANT_OPENAI_API_KEY: string | undefined;",
          "  readonly OPENAI_API_KEY: string | undefined;",
        ]
      : []),
    ...(withMcp
      ? [
          "  readonly MCP_API_TOKENS_ENABLED: string | undefined;",
          "  readonly MCP_OAUTH_CLIENTS: string | undefined;",
          "  readonly MCP_OAUTH_ENABLED: string | undefined;",
          "  readonly MCP_OAUTH_RESOURCE: string | undefined;",
          "  readonly MCP_OAUTH_WEBSITE_URL: string | undefined;",
        ]
      : []),
  ].join("\n");

  const updatedServerDts = serverDts.replace(
    /type Env = \{[\s\S]*?\};/,
    `type Env = {\n${envTypeLines}\n};`,
  );
  await writeFile(serverDtsPath, updatedServerDts, "utf8");
}

// Prune unused i18n message namespaces cleanly across both locales.
for (const locale of ["en", "es"]) {
  await editJson(`packages/i18n/src/messages/${locale}.json`, (catalog) => {
    if (!withMcp) delete catalog.mcp;
    if (!withAssistant) delete catalog.assistant;
    if (!withItems) {
      delete catalog.items;
      deleteKeys(catalog.common, ["items"]);
    }
  });
}

// Prune unused turbo.json env variables and template-only validation task.
await editJson("turbo.json", (config) => {
  const tasks = config.tasks as Record<string, { env?: string[] }> | undefined;
  if (!tasks) return;
  delete tasks["check-template"];
  const dropEnv = new Set<string>([
    ...(!withAssistant
      ? [
          "ASSISTANT_ENABLED",
          "ASSISTANT_MODEL",
          "ASSISTANT_OPENAI_API_KEY",
          "OPENAI_API_KEY",
        ]
      : []),
    ...(!withMcp ? ["MCP_API_URL", "MCP_OAUTH_ISSUER", "MCP_RESOURCE_URL"] : []),
  ]);
  for (const task of Object.values(tasks)) {
    if (Array.isArray(task.env)) {
      task.env = task.env.filter((name) => !dropEnv.has(name));
    }
  }
});

// Strip template-only check-template commands and CI step from generated projects.
await editJson("package.json", (pkg) => {
  deleteKeys(pkg.scripts, ["check-template"]);
});
await editJson("packages/i18n/package.json", (pkg) => {
  deleteKeys(pkg.scripts, ["check-template"]);
});
{
  const workflowPath = join(target, ".github/workflows/validate.yml");
  const workflow = await readFile(workflowPath, "utf8");
  const cleaned = workflow.replace(/^\s*-\s*run:\s*bun run check-template\n/gm, "");
  await writeFile(workflowPath, cleaned, "utf8");
}
