import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import {
  CLI_BRAND,
  CONTRACT_VERSION,
  mcpResourceScheme,
  operationNames,
  operations,
  toMcpToolName,
} from "@turbotemplate/cli-contracts";
import {
  CliApiError,
  createBoundStdioClient,
  createCredentialStore,
  createHostedMcpHandler,
  createMemorySecretBackend,
  createTemplateMcpServer,
  envVarName,
  formatHumanRecord,
  gatewayFetch,
  parseFieldSelection,
  parseOutputFormat,
  readBoundedBytes,
  readBoundedJson,
  redactSecrets,
  refreshOAuthTokens,
  resolveClientCredentials,
  runBrowserOAuthLogin,
  selectFields,
  writeConfig,
} from "../src";

const VALID_TOKEN = `mcp_oauth_${"a".repeat(64)}`;
const cleanup: Array<() => void> = [];

afterEach(() => {
  while (cleanup.length > 0) {
    cleanup.pop()?.();
  }
});

describe("hosted HTTP MCP transport and client interop", () => {
  it("serves RFC 9728 metadata, enforces auth & bounds, and executes MCP tools/resources over real HTTP", async () => {
    const items = [
      {
        id: "item-1",
        title: "Roadmap",
        notes: "Initial notes",
        status: "active",
        priority: "high",
        revision: 1,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ];

    // Synthetic Convex gateway server
    const gatewayServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (request.headers.get("authorization") !== `Bearer ${VALID_TOKEN}`) {
          return Response.json(
            {
              ok: false,
              requestId: "req-unauth",
              error: { code: "AUTH_REQUIRED", message: "Invalid token." },
            },
            { status: 401 },
          );
        }
        const body = (await request.json()) as {
          operation: string;
          input: Record<string, unknown>;
        };
        const requestId = "req-ok";
        if (body.operation === "diagnostics.status") {
          return Response.json({
            ok: true,
            requestId,
            data: {
              contractVersion: CONTRACT_VERSION,
              viewer: { id: "user-1", name: "Test User" },
              auth: {
                mechanism: "oauth",
                expiresAt: Date.now() + 60_000,
                scopes: ["read:profile", "read:items", "write:items"],
              },
              access: { status: "ready" },
              operations: operationNames.map((name) => ({
                name,
                availability: { enabled: true },
              })),
            },
          });
        }
        if (body.operation === "items.list") {
          return Response.json({
            ok: true,
            requestId,
            data: { items, nextCursor: null, hasMore: false },
          });
        }
        if (body.operation === "items.create") {
          const created = {
            id: `item-${items.length + 1}`,
            title: String(body.input.title),
            notes: String(body.input.notes ?? ""),
            status: String(body.input.status ?? "draft"),
            priority: String(body.input.priority ?? "medium"),
            revision: 1,
            createdAt: 3000,
            updatedAt: 3000,
          };
          items.push(created);
          return Response.json({ ok: true, requestId, data: created });
        }
        return Response.json(
          {
            ok: false,
            requestId,
            error: { code: "UNKNOWN_OPERATION", message: "Not mocked." },
          },
          { status: 404 },
        );
      },
    });
    cleanup.push(() => gatewayServer.stop(true));

    let mcpUrl = "";
    let handler: ReturnType<typeof createHostedMcpHandler> | undefined;
    const mcpServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (!handler) throw new Error("Handler not ready");
        return handler.fetch(request);
      },
    });
    cleanup.push(() => mcpServer.stop(true));

    mcpUrl = `http://127.0.0.1:${mcpServer.port}/api/mcp`;
    const gatewayUrl = `http://127.0.0.1:${gatewayServer.port}`;
    handler = createHostedMcpHandler({
      resourceUrl: mcpUrl,
      apiUrl: gatewayUrl,
      authorizationServerUrl: gatewayUrl,
    });

    // 1. Protected resource metadata
    const metaRes = await fetch(
      `http://127.0.0.1:${mcpServer.port}/.well-known/oauth-protected-resource/api/mcp`,
    );
    expect(metaRes.status).toBe(200);
    const meta = (await metaRes.json()) as {
      resource: string;
      authorization_servers: string[];
    };
    expect(meta.resource).toBe(mcpUrl);
    expect(meta.authorization_servers).toEqual([gatewayUrl]);

    // 2. Unauthenticated POST returns 401 with WWW-Authenticate challenge
    const unauth = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("www-authenticate")).toContain(
      "resource_metadata=",
    );

    // 3. Disallowed Origin returns 403
    const badOrigin = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        Authorization: `Bearer ${VALID_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(badOrigin.status).toBe(403);

    // 4. Real MCP SDK client connects, discovers tools/resources, and calls tools
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: { Authorization: `Bearer ${VALID_TOKEN}` },
      },
    });
    await client.connect(transport);
    cleanup.push(() => {
      void client.close();
    });

    const toolList = await client.listTools();
    const expectedMcpTools = operationNames
      .filter((name) => operations[name].exposeInMcp)
      .map((name) => toMcpToolName(name));
    expect(toolList.tools.map((tool) => tool.name).sort()).toEqual(
      expectedMcpTools.sort(),
    );

    const listed = await client.callTool({
      name: toMcpToolName("items.list"),
      arguments: { limit: 10 },
    });
    expect(listed.structuredContent).toMatchObject({
      hasMore: false,
      items: [{ id: "item-1", title: "Roadmap" }],
    });

    const created = await client.callTool({
      name: toMcpToolName("items.create"),
      arguments: { title: "Added via MCP", priority: "high" },
    });
    expect(created.structuredContent).toMatchObject({
      title: "Added via MCP",
      priority: "high",
    });

    const resources = await client.listResources();
    expect(resources.resources.map((r) => r.name).sort()).toEqual([
      "capabilities",
      "recent-items",
    ]);

    const capResource = await client.readResource({
      uri: `${mcpResourceScheme(CLI_BRAND)}://capabilities`,
    });
    const firstContent = capResource.contents[0];
    expect(
      firstContent && "text" in firstContent ? firstContent.text : "",
    ).toContain("items.list");
  });

  it("serves canonical tools over real stdio transport via the CLI binary", async () => {
    const gatewayServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = (await request.json()) as { operation: string };
        const requestId = "req-stdio";
        if (body.operation === "diagnostics.status") {
          return Response.json({
            ok: true,
            requestId,
            data: {
              contractVersion: CONTRACT_VERSION,
              viewer: { id: "user-1", name: "Stdio User" },
              auth: {
                mechanism: "api_token",
                expiresAt: null,
                scopes: ["read:profile", "read:items"],
              },
              access: { status: "ready" },
              operations: operationNames.map((name) => ({
                name,
                availability: {
                  enabled:
                    name === "diagnostics.status" ||
                    name === "viewer.get" ||
                    name === "profile.get" ||
                    name === "profile.getCapabilities" ||
                    name === "items.list" ||
                    name === "items.get" ||
                    name === "items.summarize",
                  ...(name.startsWith("items.create") ||
                  name.includes("Proposal") ||
                  name.includes("Change") ||
                  name.startsWith("proposals.")
                    ? { reason: "missing_scope" as const }
                    : {}),
                },
              })),
            },
          });
        }
        if (body.operation === "items.summarize") {
          return Response.json({
            ok: true,
            requestId,
            data: {
              totalCount: 1,
              truncated: false,
              byStatus: { draft: 0, active: 1, done: 0 },
              byPriority: { low: 0, medium: 0, high: 1 },
              recent: [],
            },
          });
        }
        return Response.json(
          {
            ok: false,
            requestId,
            error: { code: "UNKNOWN_OPERATION", message: "Not mocked." },
          },
          { status: 404 },
        );
      },
    });
    cleanup.push(() => gatewayServer.stop(true));

    const envPrefix = CLI_BRAND.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
    const baseEnv = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    const transport = new StdioClientTransport({
      command: "bun",
      args: [join(import.meta.dir, "../src/main.ts"), "mcp", "serve"],
      env: {
        ...baseEnv,
        [`${envPrefix}_API_URL`]: `http://127.0.0.1:${gatewayServer.port}`,
        [`${envPrefix}_TOKEN`]: `mcp_pat_${"c".repeat(64)}`,
      },
    });
    const client = new Client({ name: "stdio-test", version: "1.0.0" });
    await client.connect(transport);
    cleanup.push(() => {
      void client.close();
    });

    const toolList = await client.listTools();
    const names = toolList.tools.map((tool) => tool.name);
    expect(names).toContain(toMcpToolName("items.summarize"));
    // Write tools must be hidden when write:items is not granted.
    expect(names).not.toContain(toMcpToolName("items.create"));

    const summary = await client.callTool({
      name: toMcpToolName("items.summarize"),
      arguments: {},
    });
    expect(summary.structuredContent).toMatchObject({ totalCount: 1 });
  });
});

describe("CLI presentation and credential store", () => {
  it("validates formats, field selection, human output, and secret redaction", () => {
    expect(parseOutputFormat({})).toBe("json");
    expect(parseOutputFormat({ format: "human" })).toBe("human");
    expect(() => parseOutputFormat({ json: true, format: "human" })).toThrow();

    const fields = parseFieldSelection("id,title", "json");
    expect(selectFields({ id: "1", title: "A", extra: true }, fields)).toEqual({
      id: "1",
      title: "A",
    });
    expect(() => parseFieldSelection("a.b", "json")).toThrow();
    expect(() => parseFieldSelection("id,id", "json")).toThrow();
    expect(() => parseFieldSelection("id", "human")).toThrow();

    expect(formatHumanRecord({ title: "Demo", count: 2 })).toContain(
      "title: Demo",
    );
    expect(redactSecrets(`Bearer ${VALID_TOKEN}`)).not.toContain(VALID_TOKEN);
  });

  it("saves, reads, and deletes secrets via pluggable store with lock discipline", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cli-store-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const store = createCredentialStore({
      configPath: join(dir, "config.json"),
      backend: createMemorySecretBackend(),
    });
    const apiUrl = "https://demo.convex.site";
    await store.withLock(async () => {
      await store.saveApiToken(apiUrl, `mcp_pat_${"b".repeat(64)}`);
    });
    expect(await store.readApiToken(apiUrl)).toBe(`mcp_pat_${"b".repeat(64)}`);
    await store.deleteApiToken(apiUrl);
    expect(await store.readApiToken(apiUrl)).toBeNull();
  });

  it("binds stdio MCP sessions to their initial account while allowing same-account OAuth token rotation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cli-stdio-bind-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const configPath = join(dir, "config.json");
    const backend = createMemorySecretBackend();

    const ALICE_OAUTH_1 = `mcp_oauth_${"1".repeat(64)}`;
    const ALICE_OAUTH_2 = `mcp_oauth_${"2".repeat(64)}`;
    const BOB_OAUTH = `mcp_oauth_${"3".repeat(64)}`;
    const ALICE_PAT = `mcp_pat_${"4".repeat(64)}`;
    const BOB_PAT = `mcp_pat_${"5".repeat(64)}`;

    const observedTokens: string[] = [];
    const gatewayServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const auth = request.headers.get("authorization") ?? "";
        const token = auth.replace(/^Bearer /, "");
        observedTokens.push(token);
        const isAlice =
          token === ALICE_OAUTH_1 ||
          token === ALICE_OAUTH_2 ||
          token === ALICE_PAT;
        const isBob = token === BOB_OAUTH || token === BOB_PAT;
        if (!isAlice && !isBob) {
          return Response.json(
            {
              ok: false,
              requestId: "req-401",
              error: { code: "AUTH_REQUIRED", message: "Invalid token." },
            },
            { status: 401 },
          );
        }
        const viewer = isAlice
          ? { id: "alice", name: "Alice" }
          : { id: "bob", name: "Bob" };
        const mechanism = token.startsWith("mcp_oauth_")
          ? "oauth"
          : "api_token";
        const body = (await request.json()) as { operation: string };
        if (body.operation === "diagnostics.status") {
          return Response.json({
            ok: true,
            requestId: "req-st",
            data: {
              contractVersion: CONTRACT_VERSION,
              viewer,
              auth: {
                mechanism,
                expiresAt: mechanism === "oauth" ? Date.now() + 600_000 : null,
                scopes: ["read:profile", "read:items"],
              },
              access: { status: "ready" },
              operations: operationNames.map((name) => ({
                name,
                availability: { enabled: true },
              })),
            },
          });
        }
        if (body.operation === "viewer.get") {
          return Response.json({ ok: true, requestId: "req-v", data: viewer });
        }
        if (body.operation === "items.summarize") {
          return Response.json({
            ok: true,
            requestId: "req-s",
            data: {
              totalCount: isAlice ? 1 : 99,
              truncated: false,
              byStatus: { draft: 0, active: 1, done: 0 },
              byPriority: { low: 0, medium: 0, high: 1 },
              recent: [],
            },
          });
        }
        return Response.json(
          {
            ok: false,
            requestId: "req-404",
            error: { code: "UNKNOWN_OPERATION", message: "Unknown." },
          },
          { status: 404 },
        );
      },
    });
    cleanup.push(() => gatewayServer.stop(true));

    const apiUrl = `http://127.0.0.1:${gatewayServer.port}`;
    const store = createCredentialStore({ configPath, backend });

    // Case 1: API token stays pinned even if another login overwrites saved config/keychain.
    await writeConfig({ apiUrl, authMode: "api_token" }, configPath);
    await store.saveApiToken(apiUrl, ALICE_PAT);

    // Env token (`MCP_TOKEN` and `<PROJECT>_TOKEN`) takes precedence over saved keychain credentials.
    const prevMcpToken = process.env.MCP_TOKEN;
    const brandTokenVar = envVarName("TOKEN");
    const prevBrandToken = process.env[brandTokenVar];
    try {
      delete process.env[brandTokenVar];
      process.env.MCP_TOKEN = BOB_PAT;
      const fromMcpEnv = await resolveClientCredentials({
        configPath,
        secretBackend: backend,
      });
      expect(fromMcpEnv.accessToken).toBe(BOB_PAT);
      expect(fromMcpEnv.source).toBe("explicit");

      process.env[brandTokenVar] = ALICE_PAT;
      const fromBrandEnv = await resolveClientCredentials({
        configPath,
        secretBackend: backend,
      });
      expect(fromBrandEnv.accessToken).toBe(ALICE_PAT);
      expect(fromBrandEnv.source).toBe("explicit");
    } finally {
      if (prevMcpToken === undefined) delete process.env.MCP_TOKEN;
      else process.env.MCP_TOKEN = prevMcpToken;
      if (prevBrandToken === undefined) delete process.env[brandTokenVar];
      else process.env[brandTokenVar] = prevBrandToken;
    }

    const patBound = await createBoundStdioClient({
      configPath,
      secretBackend: backend,
    });
    await store.saveApiToken(apiUrl, BOB_PAT);
    const patSummary = await patBound.client.call("items.summarize", {});
    expect(patSummary.totalCount).toBe(1);
    expect(observedTokens.at(-1)).toBe(ALICE_PAT);

    // Case 2: OAuth allows token rotation for Alice, but rejects switching to Bob.
    const resource = "https://example.com/api/mcp";
    await writeConfig(
      {
        apiUrl,
        authMode: "oauth",
        oauth: { issuer: apiUrl, clientId: "cli-static", resource },
      },
      configPath,
    );
    await store.saveOAuthSession({
      apiUrl,
      issuer: apiUrl,
      clientId: "cli-static",
      resource,
      accessToken: ALICE_OAUTH_1,
      refreshToken: `mcp_refresh_${"a".repeat(64)}`,
      expiresAt: Date.now() + 600_000,
      scopes: ["read:profile", "read:items"],
    });
    const oauthBound = await createBoundStdioClient({
      configPath,
      secretBackend: backend,
    });

    // Same account rotated token succeeds.
    await store.saveOAuthSession({
      apiUrl,
      issuer: apiUrl,
      clientId: "cli-static",
      resource,
      accessToken: ALICE_OAUTH_2,
      refreshToken: `mcp_refresh_${"b".repeat(64)}`,
      expiresAt: Date.now() + 600_000,
      scopes: ["read:profile", "read:items"],
    });
    const rotatedSummary = await oauthBound.client.call("items.summarize", {});
    expect(rotatedSummary.totalCount).toBe(1);

    // Different account replacing the saved OAuth session fails closed.
    await store.saveOAuthSession({
      apiUrl,
      issuer: apiUrl,
      clientId: "cli-static",
      resource,
      accessToken: BOB_OAUTH,
      refreshToken: `mcp_refresh_${"c".repeat(64)}`,
      expiresAt: Date.now() + 600_000,
      scopes: ["read:profile", "read:items"],
    });
    await expect(oauthBound.client.call("items.summarize", {})).rejects.toThrow(
      "Authenticated account changed",
    );
  });

  it("validates --fields before dispatching writes, forwards stdin tokens cleanly, enforces body timeouts, and serves valid resource URIs for underscored/digit brands", async () => {
    // 1. Validate --fields BEFORE calling the gateway on write commands, and verify direct stdin token forwarding.
    const receivedOperations: string[] = [];
    const receivedAuthHeaders: string[] = [];
    const mockGateway = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        receivedAuthHeaders.push(request.headers.get("authorization") ?? "");
        const body = (await request.json()) as { operation: string };
        receivedOperations.push(body.operation);
        return Response.json(
          {
            ok: false,
            requestId: "req-auth-check",
            error: { code: "AUTH_REQUIRED", message: "Synthetic rejection." },
          },
          { status: 401 },
        );
      },
    });
    cleanup.push(() => mockGateway.stop(true));

    const envPrefix = CLI_BRAND.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
    const cliEntry = join(import.meta.dir, "../src/main.ts");
    const baseEnv = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    const fakePat = `mcp_pat_${"f".repeat(64)}`;

    // Invalid --fields on `items create` must exit 1 WITHOUT contacting the gateway.
    const invalidFieldProc = Bun.spawn(
      [
        "bun",
        cliEntry,
        "--api-url",
        `http://127.0.0.1:${mockGateway.port}`,
        "--fields",
        "itemId",
        "items",
        "create",
        "--title",
        "Should not send",
      ],
      {
        env: { ...baseEnv, [`${envPrefix}_TOKEN`]: fakePat },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const invalidFieldCode = await invalidFieldProc.exited;
    const invalidFieldStdout = await new Response(
      invalidFieldProc.stdout,
    ).text();
    expect(invalidFieldCode).toBe(1);
    expect(receivedOperations).toEqual([]);
    expect(JSON.parse(invalidFieldStdout)).toMatchObject({
      ok: false,
      error: { code: "CLI_ERROR" },
    });

    // Documented `bun packages/cli/src/main.ts ... login --token-stdin --json` forwards stdin cleanly and emits pure JSON.
    const stdinProc = Bun.spawn(
      [
        "bun",
        cliEntry,
        "--api-url",
        `http://127.0.0.1:${mockGateway.port}`,
        "--json",
        "login",
        "--token-stdin",
      ],
      {
        env: baseEnv,
        stdin: new Blob([fakePat]),
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const stdinCode = await stdinProc.exited;
    const stdinStdout = await new Response(stdinProc.stdout).text();
    expect(stdinCode).toBe(4);
    expect(receivedOperations).toEqual(["diagnostics.status"]);
    expect(receivedAuthHeaders).toEqual([`Bearer ${fakePat}`]);
    expect(JSON.parse(stdinStdout)).toMatchObject({
      ok: false,
      error: { code: "AUTH_REQUIRED", requestId: "req-auth-check" },
    });

    // 2. Enforces timeout through full response body consumption, not just headers.
    const slowBodyServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            setTimeout(() => {
              try {
                controller.enqueue(
                  new TextEncoder().encode(JSON.stringify({ ok: true })),
                );
                controller.close();
              } catch {
                // Stream cancelled on client timeout.
              }
            }, 400);
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    cleanup.push(() => slowBodyServer.stop(true));

    const startedAt = Date.now();
    const slowRes = await gatewayFetch(
      `http://127.0.0.1:${slowBodyServer.port}/slow`,
      { method: "GET" },
      { timeoutMs: 75 },
    );
    await expect(readBoundedJson(slowRes)).rejects.toThrow(/timed out/i);
    expect(Date.now() - startedAt).toBeLessThan(300);

    // 3. Underscored and digit-prefixed project names register valid readable MCP resource URIs.
    const { WebStandardStreamableHTTPServerTransport } = await import(
      "@modelcontextprotocol/server"
    );
    const oddBrand = "123_my_app";
    const oddStatus = {
      contractVersion: CONTRACT_VERSION,
      viewer: { id: "user-1", name: "Test" },
      auth: {
        mechanism: "api_token" as const,
        expiresAt: null,
        scopes: ["read:profile" as const],
      },
      access: { status: "ready" as const },
      operations: operationNames.map((name) => ({
        name,
        availability: { enabled: true } as const,
      })),
    };
    const oddMcpServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const transport = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        const server = createTemplateMcpServer(
          oddStatus,
          {
            call: async () => {
              throw new Error("Unused");
            },
          },
          oddBrand,
        );
        await server.connect(transport);
        try {
          return await transport.handleRequest(request);
        } finally {
          await server.close();
          await transport.close();
        }
      },
    });
    cleanup.push(() => oddMcpServer.stop(true));

    const oddClient = new Client({ name: "odd-brand-client", version: "1.0" });
    await oddClient.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${oddMcpServer.port}/mcp`),
      ),
    );
    cleanup.push(() => {
      void oddClient.close();
    });
    const oddResources = await oddClient.listResources();
    const capUri = oddResources.resources.find(
      (r) => r.name === "capabilities",
    )?.uri;
    expect(capUri).toBe("app-123-my-app://capabilities");
    const capRead = await oddClient.readResource({ uri: capUri ?? "" });
    expect(
      capRead.contents[0] && "text" in capRead.contents[0]
        ? capRead.contents[0].text
        : "",
    ).toContain("contractVersion");
  });

  it("handles already-aborted requests without unhandled rejections and maps OAuth auth/scope errors to CliApiError", async () => {
    // 1. Already-aborted signal in readBoundedBytes and hosted MCP handler must produce zero unhandled rejections.
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const aborted = new AbortController();
      aborted.abort(new Error("Already cancelled"));
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("{}"));
          controller.close();
        },
      });
      await expect(
        readBoundedBytes(stream, 1024, aborted.signal),
      ).rejects.toThrow("Already cancelled");

      const hosted = createHostedMcpHandler({
        resourceUrl: "http://127.0.0.1:4100/api/mcp",
        apiUrl: "http://127.0.0.1:4101",
        authorizationServerUrl: "http://127.0.0.1:4101",
      });
      const abortedRequest = new Request("http://127.0.0.1:4100/api/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${VALID_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: "{}",
        signal: aborted.signal,
      });
      const abortedRes = await hosted.fetch(abortedRequest);
      expect(abortedRes.status).toBe(504);

      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    // 2. OAuth denial and invalid_grant / invalid_scope map to CliApiError (exit 4), while 503 stays generic Error (exit 1).
    let tokenErrorBody: Record<string, string> = { error: "invalid_grant" };
    let tokenStatus = 400;
    const oauthServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url);
        const serverIssuer = url.origin;
        if (url.pathname === "/.well-known/oauth-authorization-server") {
          return Response.json({
            issuer: serverIssuer,
            authorization_endpoint: `${serverIssuer}/oauth/authorize`,
            registration_endpoint: `${serverIssuer}/oauth/register`,
            token_endpoint: `${serverIssuer}/oauth/token`,
            code_challenge_methods_supported: ["S256"],
          });
        }
        if (url.pathname === "/oauth/token") {
          return Response.json(tokenErrorBody, { status: tokenStatus });
        }
        return new Response("Not found", { status: 404 });
      },
    });
    cleanup.push(() => oauthServer.stop(true));

    const issuer = `http://127.0.0.1:${oauthServer.port}`;
    const baseSession = {
      apiUrl: issuer,
      issuer,
      clientId: "cli-static",
      resource: "https://example.com/api/mcp",
      accessToken: VALID_TOKEN,
      refreshToken: `mcp_refresh_${"d".repeat(64)}`,
      expiresAt: Date.now() - 1000,
      scopes: ["read:profile" as const],
    };

    // invalid_grant -> CliApiError("AUTH_REQUIRED")
    tokenStatus = 400;
    tokenErrorBody = { error: "invalid_grant" };
    await expect(refreshOAuthTokens(baseSession)).rejects.toMatchObject({
      name: "Error",
      code: "AUTH_REQUIRED",
    });

    // invalid_scope -> CliApiError("SCOPE_REQUIRED")
    tokenStatus = 400;
    tokenErrorBody = { error: "invalid_scope" };
    await expect(refreshOAuthTokens(baseSession)).rejects.toMatchObject({
      code: "SCOPE_REQUIRED",
    });

    // 503 server error -> plain Error (not CliApiError)
    tokenStatus = 503;
    tokenErrorBody = { error: "temporarily_unavailable" };
    try {
      await refreshOAuthTokens(baseSession);
      throw new Error("Expected failure");
    } catch (error) {
      expect(error).not.toBeInstanceOf(CliApiError);
    }

    // Browser OAuth callback with error=access_denied -> CliApiError("AUTH_REQUIRED") AND complete HTML response
    let callbackFetch: Promise<Response> | undefined;
    try {
      await runBrowserOAuthLogin({
        apiUrl: issuer,
        issuer,
        resource: "https://example.com/api/mcp",
        clientId: "cli-static",
        onAuthUrl: (authUrl) => {
          const parsed = new URL(authUrl);
          const redirectUri = parsed.searchParams.get("redirect_uri") ?? "";
          const state = parsed.searchParams.get("state") ?? "";
          const callback = new URL(redirectUri);
          callback.searchParams.set("state", state);
          callback.searchParams.set("iss", issuer);
          callback.searchParams.set("error", "access_denied");
          callbackFetch = fetch(callback.toString());
        },
      });
      throw new Error("Expected denial");
    } catch (error) {
      expect(error).toBeInstanceOf(CliApiError);
      expect((error as CliApiError).code).toBe("AUTH_REQUIRED");
    }
    const deniedCallbackRes = await callbackFetch;
    expect(deniedCallbackRes?.status).toBe(200);
    expect(await deniedCallbackRes?.text()).toContain(
      "Authorization cancelled",
    );

    // 3. Cancellation during discovery and DCR produces zero unhandled rejections and never opens authUrl.
    const unhandledCancel: unknown[] = [];
    const onUnhandledCancel = (reason: unknown) => unhandledCancel.push(reason);
    process.on("unhandledRejection", onUnhandledCancel);
    let delayDiscovery = false;
    const slowOAuthServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        const serverIssuer = url.origin;
        if (url.pathname === "/.well-known/oauth-authorization-server") {
          if (delayDiscovery) {
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
          return Response.json({
            issuer: serverIssuer,
            authorization_endpoint: `${serverIssuer}/oauth/authorize`,
            registration_endpoint: `${serverIssuer}/oauth/register`,
            token_endpoint: `${serverIssuer}/oauth/token`,
            code_challenge_methods_supported: ["S256"],
          });
        }
        if (url.pathname === "/oauth/register") {
          await new Promise((resolve) => setTimeout(resolve, 250));
          return Response.json({ client_id: "dcr_late" }, { status: 201 });
        }
        if (url.pathname === "/oauth/authorize") {
          const redirectUri = url.searchParams.get("redirect_uri") ?? "";
          const state = url.searchParams.get("state") ?? "";
          const scope = url.searchParams.get("scope") ?? "";
          const cb = new URL(redirectUri);
          cb.searchParams.set("state", state);
          cb.searchParams.set("iss", serverIssuer);
          cb.searchParams.set(
            "error",
            scope.includes("write:items") ? "invalid_scope" : "access_denied",
          );
          return Response.redirect(cb.toString(), 302);
        }
        return new Response("Not found", { status: 404 });
      },
    });
    cleanup.push(() => slowOAuthServer.stop(true));

    try {
      const slowIssuer = `http://127.0.0.1:${slowOAuthServer.port}`;
      // Cancel during DCR: must reject cleanly without unhandledRejection.
      const dcrAbort = new AbortController();
      let openedDuringDcr = false;
      setTimeout(() => dcrAbort.abort(new Error("cancel dcr")), 40);
      await expect(
        runBrowserOAuthLogin({
          apiUrl: slowIssuer,
          issuer: slowIssuer,
          resource: "https://example.com/api/mcp",
          signal: dcrAbort.signal,
          onAuthUrl: () => {
            openedDuringDcr = true;
          },
        }),
      ).rejects.toThrow();
      expect(openedDuringDcr).toBe(false);

      // Cancel mid-flight during discovery with static client: must reject and never open authUrl.
      delayDiscovery = true;
      const discoveryAbort = new AbortController();
      setTimeout(() => discoveryAbort.abort(new Error("cancel discovery")), 30);
      let openedDuringDiscovery = false;
      await expect(
        runBrowserOAuthLogin({
          apiUrl: slowIssuer,
          issuer: slowIssuer,
          resource: "https://example.com/api/mcp",
          clientId: "cli-static",
          signal: discoveryAbort.signal,
          onAuthUrl: () => {
            openedDuringDiscovery = true;
          },
        }),
      ).rejects.toThrow();
      delayDiscovery = false;
      expect(openedDuringDiscovery).toBe(false);

      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(unhandledCancel).toEqual([]);

      // 4. Real CLI subprocess login --browser end-to-end: receives complete 200 HTML callback AND exits 4 on invalid_scope.
      const cliEntry = join(import.meta.dir, "../src/main.ts");
      const baseEnv = Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      );
      const proc = Bun.spawn(
        [
          "bun",
          cliEntry,
          "--api-url",
          slowIssuer,
          "--json",
          "login",
          "--browser",
          "--no-open",
          "--client-id",
          "cli-static",
          "--resource",
          "https://example.com/api/mcp",
          "--scope",
          "read:items",
          "write:items",
        ],
        { env: baseEnv, stdout: "pipe", stderr: "pipe" },
      );

      // Read stderr until the printed authorize URL arrives, then follow it like a browser.
      const stderrReader = proc.stderr.getReader();
      const decoder = new TextDecoder();
      let stderrText = "";
      let printedAuthUrl = "";
      while (!printedAuthUrl) {
        const chunk = await stderrReader.read();
        if (chunk.done) break;
        stderrText += decoder.decode(chunk.value, { stream: true });
        const match = stderrText.match(/Open this URL to authorize:\s*(\S+)/);
        if (match?.[1]) printedAuthUrl = match[1];
      }
      stderrReader.releaseLock();
      expect(printedAuthUrl).toContain("/oauth/authorize?");

      // Follow redirect from /oauth/authorize -> localhost callback and read full HTML response body.
      const browserRes = await fetch(printedAuthUrl);
      expect(browserRes.status).toBe(200);
      const browserHtml = await browserRes.text();
      expect(browserHtml).toContain("Authorization cancelled");

      const exitCode = await proc.exited;
      const stdoutJson = JSON.parse(await new Response(proc.stdout).text());
      expect(exitCode).toBe(4);
      expect(stdoutJson).toMatchObject({
        ok: false,
        error: { code: "SCOPE_REQUIRED" },
      });
    } finally {
      process.off("unhandledRejection", onUnhandledCancel);
    }
  });
});
