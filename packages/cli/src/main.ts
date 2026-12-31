#!/usr/bin/env bun
import {
  CLI_BRAND,
  itemPrioritySchema,
  itemStatusSchema,
  type OperationInput,
  type OperationName,
  scopeSchema,
} from "@turbotemplate/cli-contracts";
import { Command, CommanderError } from "commander";
import pc from "picocolors";
import { CliApiError, callOperation, getStatus } from "./api";
import {
  clearConfig,
  envVarName,
  getConfigPath,
  getEnv,
  readConfig,
  writeConfig,
} from "./config";
import { createCredentialStore } from "./credential-store";
import { serveMcpStdio } from "./mcp-stdio";
import { serviceUrlSchema } from "./network";
import { revokeOAuthSession, runBrowserOAuthLogin } from "./oauth-flow";
import {
  formatHumanRecord,
  type OutputFormat,
  parseFieldSelection,
  parseOutputFormat,
  redactSecrets,
  selectFields,
  validateFieldsForOperation,
} from "./presentation";

type GlobalOptions = {
  apiUrl?: string;
  json?: boolean;
  format?: string;
  fields?: string;
};

let servingMcp = false;
let currentFormat: OutputFormat = "json";
let currentFields: string[] | undefined;

function emitData(data: unknown): void {
  if (currentFormat === "json") {
    const selected = selectFields(data, currentFields);
    process.stdout.write(`${JSON.stringify(selected, null, 2)}\n`);
  } else {
    process.stdout.write(formatHumanRecord(data));
  }
}

function openBrowser(url: string): void {
  try {
    const command =
      process.platform === "darwin"
        ? ["open", url]
        : process.platform === "win32"
          ? ["cmd", "/c", "start", "", url]
          : ["xdg-open", url];
    const child = Bun.spawn(command, {
      stdout: "ignore",
      stderr: "ignore",
    });
    void child.exited.catch(() => undefined);
  } catch {
    // User still has the printed URL on stderr.
  }
}

function resolveOptions(command: Command) {
  const opts = command.optsWithGlobals<GlobalOptions>();
  currentFormat = parseOutputFormat({ json: opts.json, format: opts.format });
  currentFields = parseFieldSelection(opts.fields, currentFormat);
  return opts;
}

async function runCommandOperation<N extends OperationName>(
  command: Command,
  operation: N,
  input: OperationInput<N>,
): Promise<void> {
  const opts = resolveOptions(command);
  validateFieldsForOperation(operation, currentFields);
  emitData(await callOperation(operation, input, { apiUrl: opts.apiUrl }));
}

export function createProgram(): Command {
  const program = new Command()
    .name(CLI_BRAND)
    .description(
      `${CLI_BRAND} command-line interface and local stdio MCP server`,
    )
    .version("0.1.0")
    .option("--api-url <url>", "Convex site URL hosting the gateway")
    .option("--json", "Emit JSON output (default for data reads)")
    .option("--format <format>", "Output format: json or human")
    .option("--fields <fields>", "Comma-separated top-level JSON fields")
    .exitOverride()
    .configureOutput({ outputError: () => {} });

  program
    .command("login")
    .description("Authenticate with browser OAuth or a personal API token")
    .option("--browser", "Authenticate via OAuth 2.1 PKCE in the browser")
    .option(
      "--issuer <url>",
      "OAuth authorization server URL (defaults to api-url)",
    )
    .option("--resource <url>", "Canonical MCP resource URL")
    .option(
      "--client-id <id>",
      "Pre-registered OAuth client ID (optional with DCR)",
    )
    .option(
      "--callback-port <port>",
      "Fixed loopback callback port for pre-registered OAuth clients",
    )
    .option("--scope <scopes...>", "Requested scopes")
    .option("--no-open", "Print the login URL without opening a browser")
    .option("--token <token>", "Personal API token (prefer --token-stdin)")
    .option("--token-stdin", "Read a personal API token from stdin")
    .action(async (options, command: Command) => {
      const globals = command.optsWithGlobals<GlobalOptions>();
      const existing = await readConfig();
      const rawApiUrl = globals.apiUrl ?? getEnv("API_URL") ?? existing.apiUrl;
      if (!rawApiUrl) {
        const primaryVar = envVarName("API_URL");
        const hint =
          primaryVar === "MCP_API_URL"
            ? "MCP_API_URL"
            : `${primaryVar} or MCP_API_URL`;
        throw new Error(`Pass --api-url or set ${hint} on first login.`);
      }
      const apiUrl = serviceUrlSchema.parse(rawApiUrl);
      const store = createCredentialStore({ configPath: getConfigPath() });

      if (options.token !== undefined || options.tokenStdin) {
        if (
          options.browser ||
          (options.token !== undefined && options.tokenStdin)
        ) {
          throw new Error("Choose only one login method.");
        }
        const token = (
          options.token !== undefined
            ? String(options.token)
            : await Bun.stdin.text()
        ).trim();
        if (!/^mcp_pat_[a-f0-9]{64}$/.test(token)) {
          throw new Error("Invalid personal API token format.");
        }
        const status = await getStatus({ apiUrl, accessToken: token });
        await store.withLock(async () => {
          await store.saveApiToken(apiUrl, token);
          await writeConfig({ apiUrl, authMode: "api_token" });
        });
        if (globals.json || globals.format === "json") {
          process.stdout.write(
            `${JSON.stringify({ authenticated: true, viewer: status.viewer, scopes: status.auth.scopes }, null, 2)}\n`,
          );
        } else {
          process.stdout.write(
            `${pc.green("Authenticated")} as ${status.viewer.name ?? status.viewer.id}. Token saved in OS credential store.\n`,
          );
        }
        return;
      }

      if (options.browser) {
        const issuer = serviceUrlSchema.parse(
          options.issuer ?? getEnv("OAUTH_ISSUER") ?? apiUrl,
        );
        const rawResource = options.resource ?? getEnv("RESOURCE_URL");
        if (!rawResource) {
          throw new Error(
            "Pass --resource or set MCP_RESOURCE_URL for browser OAuth login.",
          );
        }
        const resource = serviceUrlSchema.parse(rawResource);
        const requestedScopes = options.scope?.map((scope: string) =>
          scopeSchema.parse(scope),
        );
        const callbackPort =
          options.callbackPort !== undefined
            ? Number(options.callbackPort)
            : undefined;
        if (
          callbackPort !== undefined &&
          (!Number.isInteger(callbackPort) ||
            callbackPort < 1 ||
            callbackPort > 65535)
        ) {
          throw new Error(
            "Invalid --callback-port. Provide an integer between 1 and 65535.",
          );
        }
        const abort = new AbortController();
        const cancel = () => abort.abort();
        process.once("SIGINT", cancel);
        process.once("SIGTERM", cancel);
        try {
          const session = await runBrowserOAuthLogin({
            apiUrl,
            issuer,
            resource,
            clientId: options.clientId ?? getEnv("OAUTH_CLIENT_ID"),
            callbackPort,
            scopes: requestedScopes,
            signal: abort.signal,
            onAuthUrl: (url) => {
              process.stderr.write(`Open this URL to authorize: ${url}\n`);
              if (options.open !== false) openBrowser(url);
            },
          });
          await store.withLock(async () => {
            await store.saveOAuthSession(session);
            await writeConfig({
              apiUrl: session.apiUrl,
              authMode: "oauth",
              oauth: {
                issuer: session.issuer,
                clientId: session.clientId,
                resource: session.resource,
              },
            });
          });
          if (globals.json || globals.format === "json") {
            process.stdout.write(
              `${JSON.stringify({ authenticated: true, expiresAt: session.expiresAt, scopes: session.scopes }, null, 2)}\n`,
            );
          } else {
            process.stdout.write(
              `${pc.green("Authenticated")} via browser OAuth. Credentials saved in OS credential store.\n`,
            );
          }
        } finally {
          process.removeListener("SIGINT", cancel);
          process.removeListener("SIGTERM", cancel);
        }
        return;
      }

      throw new Error("Specify --browser or --token-stdin.");
    });

  program
    .command("logout")
    .description(
      "Revoke OAuth grant (if applicable) and remove saved local credentials",
    )
    .action(async (_options, command: Command) => {
      const globals = command.optsWithGlobals<GlobalOptions>();
      const configPath = getConfigPath();
      const saved = await readConfig(configPath);
      const savedApiUrl = saved.apiUrl;
      const store = createCredentialStore({ configPath });
      if (savedApiUrl && saved.authMode === "oauth") {
        await store.withLock(async () => {
          const session = await store.readOAuthSession(savedApiUrl);
          if (session) {
            await revokeOAuthSession(session);
          }
          await store.deleteOAuthSession(savedApiUrl);
          await clearConfig(configPath);
        });
      } else if (savedApiUrl && saved.authMode === "api_token") {
        await store.withLock(async () => {
          await store.deleteApiToken(savedApiUrl);
          await clearConfig(configPath);
        });
      } else {
        await clearConfig(configPath);
      }
      if (globals.json || globals.format === "json") {
        process.stdout.write(`${JSON.stringify({ loggedOut: true })}\n`);
      } else {
        process.stdout.write("Logged out.\n");
      }
    });

  program
    .command("whoami")
    .description("Show the authenticated account")
    .action(async (_options, command) => {
      await runCommandOperation(command, "viewer.get", {});
    });

  program
    .command("status")
    .description(
      "Show credential status, granted scopes, and enabled operations",
    )
    .action(async (_options, command) => {
      await runCommandOperation(command, "diagnostics.status", {});
    });

  const profile = program
    .command("profile")
    .description("Read account profile and capabilities");
  profile
    .command("show")
    .description("Show account profile and preferences")
    .action(async (_options, command) => {
      await runCommandOperation(command, "profile.get", {});
    });
  profile
    .command("capabilities")
    .description("List available gateway operations and scopes")
    .action(async (_options, command) => {
      await runCommandOperation(command, "profile.getCapabilities", {});
    });

  const items = program
    .command("items")
    .description("Read, create, and propose changes to workspace items");
  items
    .command("list")
    .option("--status <status>", "Filter by draft, active, or done")
    .option("--limit <n>", "Page size (1-50)", "20")
    .option("--cursor <cursor>", "Pagination cursor")
    .action(async (options, command) => {
      await runCommandOperation(command, "items.list", {
        status: options.status
          ? itemStatusSchema.parse(options.status)
          : undefined,
        limit: Number(options.limit),
        cursor: options.cursor ?? null,
      });
    });
  items.command("get <itemId>").action(async (itemId, _options, command) => {
    await runCommandOperation(command, "items.get", { itemId });
  });
  items.command("summarize").action(async (_options, command) => {
    await runCommandOperation(command, "items.summarize", {});
  });
  items
    .command("create")
    .requiredOption("--title <title>", "Item title")
    .option("--notes <notes>", "Item notes", "")
    .option("--status <status>", "draft, active, or done", "draft")
    .option("--priority <priority>", "low, medium, or high", "medium")
    .action(async (options, command) => {
      await runCommandOperation(command, "items.create", {
        title: options.title,
        notes: options.notes,
        status: itemStatusSchema.parse(options.status),
        priority: itemPrioritySchema.parse(options.priority),
      });
    });
  items
    .command("prepare-update <itemId>")
    .requiredOption("--expected-revision <n>", "Current item revision")
    .requiredOption("--idempotency-key <key>", "Unique idempotency key")
    .option("--title <title>", "Updated title")
    .option("--notes <notes>", "Updated notes")
    .option("--status <status>", "Updated status")
    .option("--priority <priority>", "Updated priority")
    .action(async (itemId, options, command) => {
      await runCommandOperation(command, "items.prepareChange", {
        idempotencyKey: options.idempotencyKey,
        change: {
          kind: "update",
          itemId,
          expectedRevision: Number(options.expectedRevision),
          patch: {
            ...(options.title !== undefined ? { title: options.title } : {}),
            ...(options.notes !== undefined ? { notes: options.notes } : {}),
            ...(options.status !== undefined
              ? { status: itemStatusSchema.parse(options.status) }
              : {}),
            ...(options.priority !== undefined
              ? { priority: itemPrioritySchema.parse(options.priority) }
              : {}),
          },
        },
      });
    });
  items
    .command("prepare-delete <itemId>")
    .requiredOption("--expected-revision <n>", "Current item revision")
    .requiredOption("--idempotency-key <key>", "Unique idempotency key")
    .action(async (itemId, options, command) => {
      await runCommandOperation(command, "items.prepareChange", {
        idempotencyKey: options.idempotencyKey,
        change: {
          kind: "delete",
          itemId,
          expectedRevision: Number(options.expectedRevision),
        },
      });
    });
  items
    .command("proposal <proposalId>")
    .action(async (proposalId, _options, command) => {
      await runCommandOperation(command, "items.getProposal", { proposalId });
    });
  items
    .command("apply <proposalId>")
    .requiredOption("--approve <digest>", "Exact approval digest from proposal")
    .option("--confirm", "Confirm permanent deletion", false)
    .action(async (proposalId, options, command) => {
      await runCommandOperation(command, "items.applyChange", {
        proposalId,
        approvalDigest: options.approve,
        confirm: Boolean(options.confirm),
      });
    });

  const proposals = program
    .command("proposals")
    .description("List and cancel prepared item change proposals");
  proposals
    .command("list")
    .option("--limit <n>", "Maximum proposals (1-50)", "20")
    .action(async (options, command) => {
      await runCommandOperation(command, "proposals.list", {
        limit: Number(options.limit),
      });
    });
  proposals
    .command("cancel <proposalId>")
    .action(async (proposalId, _options, command) => {
      await runCommandOperation(command, "proposals.cancel", { proposalId });
    });

  const mcp = program
    .command("mcp")
    .description("Model Context Protocol server");
  mcp
    .command("serve")
    .description("Serve the canonical MCP server over stdio")
    .action(async (_options, command: Command) => {
      servingMcp = true;
      const globals = command.optsWithGlobals<GlobalOptions>();
      await serveMcpStdio({ apiUrl: globals.apiUrl });
    });

  return program;
}

if (import.meta.main) {
  const program = createProgram();
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    if (error instanceof CommanderError && error.exitCode === 0) {
      process.exit(0);
    }
    const code =
      error instanceof CliApiError
        ? error.code
        : error instanceof CommanderError
          ? "INVALID_ARGS"
          : "CLI_ERROR";
    const message = redactSecrets(
      error instanceof Error ? error.message : String(error),
    );
    const exitCode =
      code === "AUTH_REQUIRED" || code === "SCOPE_REQUIRED" ? 4 : 1;

    if (!servingMcp && currentFormat === "json") {
      process.stdout.write(
        `${JSON.stringify({
          ok: false,
          error: {
            code,
            message,
            ...(error instanceof CliApiError && error.requestId
              ? { requestId: error.requestId }
              : {}),
            ...(error instanceof CliApiError &&
            error.retryAfterSeconds !== undefined
              ? { retryAfterSeconds: error.retryAfterSeconds }
              : {}),
          },
        })}\n`,
      );
    } else {
      process.stderr.write(`${pc.red("Error:")} ${message}\n`);
    }
    process.exit(exitCode);
  }
}
