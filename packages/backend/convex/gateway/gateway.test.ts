/// <reference types="vite/client" />
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { pkceS256Challenge } from "./crypto";

const SITE_URL = "https://example.convex.site";
const WEBSITE_URL = "https://example.com";
const RESOURCE_URL = "https://example.com/api/mcp";

function createTestEnv() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t);
  return t;
}

async function gatewayCall(
  t: ReturnType<typeof createTestEnv>,
  token: string,
  operation: string,
  input: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  const response = await t.fetch("/gateway/v1", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify({ operation, input }),
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}

beforeEach(() => {
  vi.stubEnv("CONVEX_SITE_URL", SITE_URL);
  vi.stubEnv("MCP_OAUTH_ENABLED", "true");
  vi.stubEnv("MCP_OAUTH_WEBSITE_URL", WEBSITE_URL);
  vi.stubEnv("MCP_OAUTH_RESOURCE", RESOURCE_URL);
  vi.stubEnv("MCP_API_TOKENS_ENABLED", "true");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("gateway personal API tokens & proposals", () => {
  it("authenticates personal tokens, enforces scopes, and runs direct + proposal writes", async () => {
    const t = createTestEnv();
    const alice = t.withIdentity({ subject: "alice", name: "Alice" });
    const bob = t.withIdentity({ subject: "bob", name: "Bob" });

    const readOnlyToken = await alice.action(api.gateway.tokens.create, {
      name: "Read only",
      scopes: ["read:profile", "read:items"],
    });
    const fullToken = await alice.action(api.gateway.tokens.create, {
      name: "Full access",
      scopes: ["read:profile", "read:items", "write:items"],
    });
    const bobToken = await bob.action(api.gateway.tokens.create, {
      name: "Bob full",
      scopes: ["read:profile", "read:items", "write:items"],
    });

    // Only hashes are stored in the database.
    const stored = await t.run((ctx) =>
      ctx.db.query("gatewayApiTokens").collect(),
    );
    expect(JSON.stringify(stored)).not.toContain(fullToken.token);

    // Scope enforcement on read-only token.
    const deniedCreate = await gatewayCall(
      t,
      readOnlyToken.token,
      "items.create",
      { title: "Blocked" },
    );
    expect(deniedCreate.status).toBe(403);
    expect(deniedCreate.body).toMatchObject({
      ok: false,
      error: { code: "SCOPE_REQUIRED" },
    });

    // Direct write creates an item.
    const created = await gatewayCall(t, fullToken.token, "items.create", {
      title: "Launch checklist",
      notes: "Initial draft",
      priority: "high",
    });
    expect(created.status).toBe(200);
    const createdData = created.body.data as { id: string; revision: number };
    expect(createdData.revision).toBe(1);

    // Cross-user isolation via gateway.
    const bobRead = await gatewayCall(t, bobToken.token, "items.get", {
      itemId: createdData.id,
    });
    expect(bobRead.status).toBe(404);

    // Proposal prepare -> idempotent repeat -> digest mismatch -> apply.
    const prepareInput = {
      idempotencyKey: "prop-key-0001",
      change: {
        kind: "update",
        itemId: createdData.id,
        expectedRevision: 1,
        patch: { status: "active", notes: "Ready for launch" },
      },
    };
    const prepared = await gatewayCall(
      t,
      fullToken.token,
      "items.prepareChange",
      prepareInput,
    );
    expect(prepared.status).toBe(200);
    const proposal = prepared.body.data as {
      proposalId: string;
      approvalDigest: string;
      preview: { changes: Array<{ field: string }> };
    };
    expect(proposal.preview.changes.map((c) => c.field)).toEqual([
      "notes",
      "status",
    ]);

    // Repeating with the same idempotency key returns the same proposal.
    const repeated = await gatewayCall(
      t,
      fullToken.token,
      "items.prepareChange",
      prepareInput,
    );
    expect((repeated.body.data as { proposalId: string }).proposalId).toBe(
      proposal.proposalId,
    );

    // Wrong approval digest is rejected.
    const wrongDigest = await gatewayCall(
      t,
      fullToken.token,
      "items.applyChange",
      {
        proposalId: proposal.proposalId,
        approvalDigest: "wrong-digest",
      },
    );
    expect(wrongDigest.status).toBe(409);

    // Exact approval digest applies atomically.
    const applied = await gatewayCall(t, fullToken.token, "items.applyChange", {
      proposalId: proposal.proposalId,
      approvalDigest: proposal.approvalDigest,
    });
    expect(applied.status).toBe(200);
    expect(applied.body.data).toMatchObject({
      status: "applied",
      item: { status: "active", revision: 2 },
    });

    // Delete proposal requires confirm=true.
    const prepDelete = await gatewayCall(
      t,
      fullToken.token,
      "items.prepareChange",
      {
        idempotencyKey: "prop-key-0002",
        change: {
          kind: "delete",
          itemId: createdData.id,
          expectedRevision: 2,
        },
      },
    );
    const deleteProp = prepDelete.body.data as {
      proposalId: string;
      approvalDigest: string;
    };
    const missingConfirm = await gatewayCall(
      t,
      fullToken.token,
      "items.applyChange",
      {
        proposalId: deleteProp.proposalId,
        approvalDigest: deleteProp.approvalDigest,
        confirm: false,
      },
    );
    expect(missingConfirm.status).toBe(400);

    const deleted = await gatewayCall(t, fullToken.token, "items.applyChange", {
      proposalId: deleteProp.proposalId,
      approvalDigest: deleteProp.approvalDigest,
      confirm: true,
    });
    expect(deleted.status).toBe(200);

    // Revoking the personal token blocks further gateway calls immediately.
    await alice.mutation(api.gateway.tokens.revoke, { tokenId: fullToken.id });
    const afterRevoke = await gatewayCall(
      t,
      fullToken.token,
      "diagnostics.status",
    );
    expect(afterRevoke.status).toBe(401);
  });

  it("blocks write-only credentials from reading items via proposals and keeps active tokens visible past 50 revocations", async () => {
    const t = createTestEnv();
    const alice = t.withIdentity({ subject: "alice", name: "Alice" });

    const writeOnly = await alice.action(api.gateway.tokens.create, {
      name: "Write only",
      scopes: ["write:items"],
    });
    const full = await alice.action(api.gateway.tokens.create, {
      name: "Full access",
      scopes: ["read:profile", "read:items", "write:items"],
    });

    // Write-only token can directly create a new item...
    const created = await gatewayCall(t, writeOnly.token, "items.create", {
      title: "Secret item",
      notes: "Private note",
    });
    expect(created.status).toBe(200);
    const createdItem = created.body.data as { id: string };

    // ...and full token prepares a proposal on it...
    const prep = await gatewayCall(t, full.token, "items.prepareChange", {
      idempotencyKey: "secret-prop-01",
      change: {
        kind: "update",
        itemId: createdItem.id,
        expectedRevision: 1,
        patch: { status: "active" },
      },
    });
    expect(prep.status).toBe(200);
    const proposal = prep.body.data as {
      proposalId: string;
      approvalDigest: string;
    };

    // ...but write-only token CANNOT read or operate on existing items via proposals.
    for (const [op, input] of [
      [
        "items.prepareChange",
        {
          idempotencyKey: "write-only-attempt",
          change: {
            kind: "update",
            itemId: createdItem.id,
            expectedRevision: 1,
            patch: { status: "done" },
          },
        },
      ],
      ["items.getProposal", { proposalId: proposal.proposalId }],
      [
        "items.applyChange",
        {
          proposalId: proposal.proposalId,
          approvalDigest: proposal.approvalDigest,
        },
      ],
      ["proposals.list", { limit: 10 }],
      ["proposals.cancel", { proposalId: proposal.proposalId }],
    ] as const) {
      const denied = await gatewayCall(t, writeOnly.token, op, input);
      expect(denied.status).toBe(403);
      expect(denied.body).toMatchObject({
        ok: false,
        error: { code: "SCOPE_REQUIRED" },
      });
    }

    // Create and revoke 55 newer tokens: older active tokens must still show in list and count toward limit.
    for (let i = 0; i < 55; i += 1) {
      const temp = await alice.action(api.gateway.tokens.create, {
        name: `Temp ${i}`,
        scopes: ["read:profile"],
      });
      await alice.mutation(api.gateway.tokens.revoke, { tokenId: temp.id });
    }
    const listed = await alice.query(api.gateway.tokens.list, {});
    expect(listed.map((row) => row.id)).toEqual(
      expect.arrayContaining([writeOnly.id, full.id]),
    );
    expect(listed).toHaveLength(2);

    // Fill the remaining 23 active slots (25 total), then confirm the 26th rejects with TOKEN_LIMIT_REACHED.
    for (let i = 0; i < 23; i += 1) {
      await alice.action(api.gateway.tokens.create, {
        name: `Active ${i}`,
        scopes: ["read:profile"],
      });
    }
    await expect(
      alice.action(api.gateway.tokens.create, {
        name: "Over limit",
        scopes: ["read:profile"],
      }),
    ).rejects.toThrow("TOKEN_LIMIT_REACHED");
  });

  it("withholds profile displayName/email from diagnostics unless read:profile is granted", async () => {
    const t = createTestEnv();
    const emailUser = t.withIdentity({
      subject: "email-only-user",
      email: "private@example.com",
    });

    const writeOnlyPat = await emailUser.action(api.gateway.tokens.create, {
      name: "Write items only",
      scopes: ["write:items"],
    });
    const withProfilePat = await emailUser.action(api.gateway.tokens.create, {
      name: "With profile",
      scopes: ["read:profile"],
    });

    // Personal token without read:profile must NOT expose email in viewer.get or diagnostics.status.
    const patViewer = await gatewayCall(t, writeOnlyPat.token, "viewer.get");
    expect(patViewer.status).toBe(200);
    expect(patViewer.body.data).toEqual({ id: "email-only-user", name: null });
    expect(JSON.stringify(patViewer.body)).not.toContain("private@example.com");

    const patStatus = await gatewayCall(
      t,
      writeOnlyPat.token,
      "diagnostics.status",
    );
    expect(patStatus.status).toBe(200);
    expect((patStatus.body.data as { viewer: unknown }).viewer).toEqual({
      id: "email-only-user",
      name: null,
    });
    expect(JSON.stringify(patStatus.body)).not.toContain("private@example.com");

    expect(
      (await gatewayCall(t, writeOnlyPat.token, "profile.get")).status,
    ).toBe(403);

    // Personal token WITH read:profile may read displayName/email.
    const patWithProfileViewer = await gatewayCall(
      t,
      withProfilePat.token,
      "viewer.get",
    );
    expect(patWithProfileViewer.status).toBe(200);
    expect(patWithProfileViewer.body.data).toEqual({
      id: "email-only-user",
      name: "private@example.com",
    });

    // OAuth grant with only read:items also must NOT expose email in diagnostics.
    const regRes = await t.fetch("/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Items Only Client",
        redirect_uris: ["http://127.0.0.1:42900/callback"],
        scope: "read:items",
      }),
    });
    const client = (await regRes.json()) as { client_id: string };
    const verifier = "p".repeat(64);
    const authRes = await t.fetch(
      `/oauth/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: client.client_id,
        redirect_uri: "http://127.0.0.1:42900/callback",
        resource: RESOURCE_URL,
        scope: "read:items",
        state: "st-prof",
        code_challenge: await pkceS256Challenge(verifier),
        code_challenge_method: "S256",
      }).toString()}`,
      { method: "GET" },
    );
    const ref = new URL(authRes.headers.get("location") ?? "").searchParams.get(
      "request",
    );
    await emailUser.mutation(api.gateway.oauth.reviewConnection, {
      request: ref ?? "",
    });
    const { redirectUrl } = await emailUser.action(
      api.gateway.oauth.decideConnection,
      {
        request: ref ?? "",
        decision: { kind: "approve", scopes: ["read:items"] },
      },
    );
    const code = new URL(redirectUrl).searchParams.get("code") ?? "";
    const tokRes = await t.fetch("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        redirect_uri: "http://127.0.0.1:42900/callback",
        code_verifier: verifier,
        resource: RESOURCE_URL,
      }).toString(),
    });
    const oauthTokens = (await tokRes.json()) as { access_token: string };

    const oauthViewer = await gatewayCall(
      t,
      oauthTokens.access_token,
      "viewer.get",
      {},
      { "X-MCP-Resource": RESOURCE_URL },
    );
    expect(oauthViewer.status).toBe(200);
    expect(oauthViewer.body.data).toEqual({
      id: "email-only-user",
      name: null,
    });
    expect(JSON.stringify(oauthViewer.body)).not.toContain(
      "private@example.com",
    );

    const oauthStatus = await gatewayCall(
      t,
      oauthTokens.access_token,
      "diagnostics.status",
      {},
      { "X-MCP-Resource": RESOURCE_URL },
    );
    expect(oauthStatus.status).toBe(200);
    expect((oauthStatus.body.data as { viewer: unknown }).viewer).toEqual({
      id: "email-only-user",
      name: null,
    });
    expect(JSON.stringify(oauthStatus.body)).not.toContain(
      "private@example.com",
    );
  });
});

describe("OAuth 2.1 broker lifecycle", () => {
  it("supports DCR, PKCE S256 consent, exchange, gateway reads, refresh rotation, and replay revocation", async () => {
    const t = createTestEnv();
    const alice = t.withIdentity({ subject: "alice", name: "Alice" });
    const bob = t.withIdentity({ subject: "bob", name: "Bob" });

    // 1. Metadata discovery
    const metaRes = await t.fetch("/.well-known/oauth-authorization-server", {
      method: "GET",
    });
    expect(metaRes.status).toBe(200);
    const meta = (await metaRes.json()) as {
      issuer: string;
      code_challenge_methods_supported: string[];
    };
    expect(meta.issuer).toBe(SITE_URL);
    expect(meta.code_challenge_methods_supported).toContain("S256");

    // 2. Dynamic Client Registration
    const redirectUri = "http://127.0.0.1:42813/callback";
    const regRes = await t.fetch("/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Test MCP Host",
        redirect_uris: [redirectUri],
        scope: "read:profile read:items",
      }),
    });
    expect(regRes.status).toBe(201);
    const client = (await regRes.json()) as { client_id: string };

    // 3. Authorization request with S256 PKCE
    const verifier = "a".repeat(64);
    const challenge = await pkceS256Challenge(verifier);
    const authParams = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: redirectUri,
      resource: RESOURCE_URL,
      scope: "read:profile read:items",
      state: "state-123",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    const authRes = await t.fetch(`/oauth/authorize?${authParams.toString()}`, {
      method: "GET",
    });
    expect(authRes.status).toBe(302);
    const location = authRes.headers.get("location") ?? "";
    expect(location).toContain(`${WEBSITE_URL}/app/connect?request=`);
    const requestRef = new URL(location).searchParams.get("request");
    expect(requestRef).toBeTruthy();
    if (!requestRef) return;

    // 4. First review binds to Alice; Bob cannot hijack it.
    const review = await alice.mutation(api.gateway.oauth.reviewConnection, {
      request: requestRef,
    });
    expect(review?.clientName).toBe("Test MCP Host");
    expect(
      await bob.mutation(api.gateway.oauth.reviewConnection, {
        request: requestRef,
      }),
    ).toBeNull();

    // 5. Alice approves -> returns callback URL with code, state, iss.
    const { redirectUrl } = await alice.action(
      api.gateway.oauth.decideConnection,
      {
        request: requestRef,
        decision: { kind: "approve", scopes: ["read:profile", "read:items"] },
      },
    );
    const callback = new URL(redirectUrl);
    expect(callback.searchParams.get("state")).toBe("state-123");
    expect(callback.searchParams.get("iss")).toBe(SITE_URL);
    const code = callback.searchParams.get("code");
    expect(code).toBeTruthy();
    if (!code) return;

    // 6. Exchange rejects wrong PKCE verifier, succeeds with correct verifier, and is single-use.
    const badExchange = await t.fetch("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        redirect_uri: redirectUri,
        code_verifier: "b".repeat(64),
        resource: RESOURCE_URL,
      }).toString(),
    });
    expect(badExchange.status).toBe(400);

    const tokenRes = await t.fetch("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        resource: RESOURCE_URL,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tokens1 = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      scope: string;
    };
    expect(tokens1.access_token).toMatch(/^mcp_oauth_/);
    expect(tokens1.refresh_token).toMatch(/^mcp_refresh_/);

    // Code reuse fails.
    const replayCode = await t.fetch("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        resource: RESOURCE_URL,
      }).toString(),
    });
    expect(replayCode.status).toBe(400);

    // 7. Call gateway with issued OAuth access token.
    const statusRes = await gatewayCall(
      t,
      tokens1.access_token,
      "diagnostics.status",
      {},
      { "X-MCP-Resource": RESOURCE_URL },
    );
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data).toMatchObject({
      auth: { mechanism: "oauth", scopes: ["read:profile", "read:items"] },
    });

    // 8. Refresh rotation succeeds and rejects scope expansion.
    const expandScope = await t.fetch("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: tokens1.refresh_token,
        scope: "write:items",
      }).toString(),
    });
    expect(expandScope.status).toBe(400);

    const refreshRes = await t.fetch("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: tokens1.refresh_token,
      }).toString(),
    });
    expect(refreshRes.status).toBe(200);
    const tokens2 = (await refreshRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(
      (
        await gatewayCall(
          t,
          tokens2.access_token,
          "viewer.get",
          {},
          {
            "X-MCP-Resource": RESOURCE_URL,
          },
        )
      ).status,
    ).toBe(200);

    // 9. Replaying the already-rotated refresh token revokes the ENTIRE grant!
    const replayRefresh = await t.fetch("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: tokens1.refresh_token,
      }).toString(),
    });
    expect(replayRefresh.status).toBe(400);

    const revokedAfterReplay = await gatewayCall(
      t,
      tokens2.access_token,
      "viewer.get",
      {},
      { "X-MCP-Resource": RESOURCE_URL },
    );
    expect(revokedAfterReplay.status).toBe(401);
  });

  it("handles static loopback port matching, generation-safe revocation, >100 refresh rotations, and active grant limits", async () => {
    vi.stubEnv(
      "MCP_OAUTH_CLIENTS",
      JSON.stringify([
        {
          id: "cli-static",
          name: "Static CLI",
          redirectUris: ["http://127.0.0.1:42813/callback"],
          scopes: ["read:profile", "read:items", "write:items"],
        },
        {
          id: "web-static",
          name: "Web Client",
          redirectUris: ["https://client.example/callback"],
          scopes: ["read:profile"],
        },
      ]),
    );
    const t = createTestEnv();
    const alice = t.withIdentity({ subject: "alice", name: "Alice" });

    async function authorizeClient(
      clientId: string,
      redirectUri: string,
      scopes: ("read:profile" | "read:items" | "write:items")[],
    ) {
      const verifier = `v_${"x".repeat(62)}`;
      const challenge = await pkceS256Challenge(verifier);
      const authRes = await t.fetch(
        `/oauth/authorize?${new URLSearchParams({
          response_type: "code",
          client_id: clientId,
          redirect_uri: redirectUri,
          resource: RESOURCE_URL,
          scope: scopes.join(" "),
          state: "st-1",
          code_challenge: challenge,
          code_challenge_method: "S256",
        }).toString()}`,
        { method: "GET" },
      );
      expect(authRes.status).toBe(302);
      const requestRef = new URL(
        authRes.headers.get("location") ?? "",
      ).searchParams.get("request");
      expect(requestRef).toBeTruthy();
      await alice.mutation(api.gateway.oauth.reviewConnection, {
        request: requestRef ?? "",
      });
      const { redirectUrl } = await alice.action(
        api.gateway.oauth.decideConnection,
        {
          request: requestRef ?? "",
          decision: { kind: "approve", scopes },
        },
      );
      const code = new URL(redirectUrl).searchParams.get("code") ?? "";
      const tokenRes = await t.fetch("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier,
          resource: RESOURCE_URL,
        }).toString(),
      });
      expect(tokenRes.status).toBe(200);
      return (await tokenRes.json()) as {
        access_token: string;
        refresh_token: string;
      };
    }

    // 1. Static loopback client allows ephemeral port on same loopback IP & path, rejects path/non-loopback mismatches.
    const badPath = await t.fetch(
      `/oauth/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: "cli-static",
        redirect_uri: "http://127.0.0.1:54321/wrong",
        resource: RESOURCE_URL,
        scope: "read:profile",
        state: "st-bad",
        code_challenge: await pkceS256Challenge("y".repeat(64)),
        code_challenge_method: "S256",
      }).toString()}`,
      { method: "GET" },
    );
    expect(badPath.status).toBe(400);

    const badHttpsPort = await t.fetch(
      `/oauth/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: "web-static",
        redirect_uri: "https://client.example:8443/callback",
        resource: RESOURCE_URL,
        scope: "read:profile",
        state: "st-bad-port",
        code_challenge: await pkceS256Challenge("y".repeat(64)),
        code_challenge_method: "S256",
      }).toString()}`,
      { method: "GET" },
    );
    expect(badHttpsPort.status).toBe(400);

    // Disallowed scope for a valid client + validated redirect URI redirects with error=invalid_scope, state, and iss.
    const disallowedScope = await t.fetch(
      `/oauth/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: "web-static",
        redirect_uri: "https://client.example/callback",
        resource: RESOURCE_URL,
        scope: "write:items",
        state: "st-scope-denied",
        code_challenge: await pkceS256Challenge("y".repeat(64)),
        code_challenge_method: "S256",
      }).toString()}`,
      { method: "GET" },
    );
    expect(disallowedScope.status).toBe(302);
    const scopeErrorRedirect = new URL(
      disallowedScope.headers.get("location") ?? "",
    );
    expect(scopeErrorRedirect.origin + scopeErrorRedirect.pathname).toBe(
      "https://client.example/callback",
    );
    expect(scopeErrorRedirect.searchParams.get("error")).toBe("invalid_scope");
    expect(scopeErrorRedirect.searchParams.get("state")).toBe(
      "st-scope-denied",
    );
    expect(scopeErrorRedirect.searchParams.get("iss")).toBe(SITE_URL);

    const gen1 = await authorizeClient(
      "cli-static",
      "http://127.0.0.1:54321/callback",
      ["read:profile", "read:items"],
    );
    // Rotate gen1 once so gen1.refresh_token is marked used.
    const gen1Rotated = await t.fetch("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: "cli-static",
        refresh_token: gen1.refresh_token,
      }).toString(),
    });
    expect(gen1Rotated.status).toBe(200);
    const gen1Next = (await gen1Rotated.json()) as {
      access_token: string;
      refresh_token: string;
    };

    // 2. Reauthorize the same client (generation 2). Old generation replay or revoke must NOT affect gen2.
    const gen2 = await authorizeClient(
      "cli-static",
      "http://127.0.0.1:54322/callback",
      ["read:profile", "read:items"],
    );
    const staleReplay = await t.fetch("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: "cli-static",
        refresh_token: gen1.refresh_token,
      }).toString(),
    });
    expect(staleReplay.status).toBe(400);
    await t.fetch("/oauth/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: "cli-static",
        token: gen1Next.refresh_token,
      }).toString(),
    });
    expect(
      (
        await gatewayCall(
          t,
          gen2.access_token,
          "viewer.get",
          {},
          { "X-MCP-Resource": RESOURCE_URL },
        )
      ).status,
    ).toBe(200);

    // 3. Normal 10-minute refresh rotation past 100 rotations succeeds despite >100 used replay hashes.
    vi.useFakeTimers();
    const baseNow = Date.now();
    vi.setSystemTime(baseNow);
    try {
      const firstGen2Refresh = gen2.refresh_token;
      let currentRefresh = gen2.refresh_token;
      let latestAccess = gen2.access_token;
      for (let i = 1; i <= 105; i += 1) {
        vi.setSystemTime(baseNow + i * 10 * 60 * 1000);
        const res = await t.fetch("/oauth/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: "cli-static",
            refresh_token: currentRefresh,
          }).toString(),
        });
        expect(res.status).toBe(200);
        const rotated = (await res.json()) as {
          access_token: string;
          refresh_token: string;
        };
        latestAccess = rotated.access_token;
        currentRefresh = rotated.refresh_token;
      }
      expect(
        (
          await gatewayCall(
            t,
            latestAccess,
            "viewer.get",
            {},
            { "X-MCP-Resource": RESOURCE_URL },
          )
        ).status,
      ).toBe(200);

      // Replaying an earlier refresh token from the CURRENT generation still revokes the grant.
      const replayCurrent = await t.fetch("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: "cli-static",
          refresh_token: firstGen2Refresh,
        }).toString(),
      });
      expect(replayCurrent.status).toBe(400);
      expect(
        (
          await gatewayCall(
            t,
            latestAccess,
            "viewer.get",
            {},
            { "X-MCP-Resource": RESOURCE_URL },
          )
        ).status,
      ).toBe(401);

      // 4. Active grant listing stays complete past 25 revoked grants and reactivation enforces MAX_GRANTS_PER_USER.
      let stepNow = baseNow + 106 * 10 * 60 * 1000;
      vi.setSystemTime(stepNow);
      await authorizeClient("web-static", "https://client.example/callback", [
        "read:profile",
      ]);
      // Revoke 30 distinct DCR grants; web-static must still appear in listGrants.
      for (let i = 0; i < 30; i += 1) {
        stepNow += 10_000;
        vi.setSystemTime(stepNow);
        const reg = await t.fetch("/oauth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_name: `DCR Revoked ${i}`,
            redirect_uris: ["http://127.0.0.1:42000/callback"],
            scope: "read:profile",
          }),
        });
        expect(reg.status).toBe(201);
        const dcr = (await reg.json()) as { client_id: string };
        await authorizeClient(
          dcr.client_id,
          "http://127.0.0.1:42000/callback",
          ["read:profile"],
        );
        const currentGrants = await alice.query(
          api.gateway.oauth.listGrants,
          {},
        );
        const target = currentGrants.find((g) => g.clientId === dcr.client_id);
        if (target) {
          await alice.mutation(api.gateway.oauth.disconnectGrant, {
            grantId: target.id,
          });
        }
      }
      const grantsAfterRevokes = await alice.query(
        api.gateway.oauth.listGrants,
        {},
      );
      expect(grantsAfterRevokes.map((g) => g.clientId)).toEqual(["web-static"]);

      // Fill the remaining 24 active grant slots (total 25 active).
      for (let i = 0; i < 24; i += 1) {
        stepNow += 10_000;
        vi.setSystemTime(stepNow);
        const reg = await t.fetch("/oauth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_name: `DCR Active ${i}`,
            redirect_uris: ["http://127.0.0.1:42001/callback"],
            scope: "read:profile",
          }),
        });
        expect(reg.status).toBe(201);
        const dcr = (await reg.json()) as { client_id: string };
        await authorizeClient(
          dcr.client_id,
          "http://127.0.0.1:42001/callback",
          ["read:profile"],
        );
      }
      expect((await alice.query(api.gateway.oauth.listGrants, {})).length).toBe(
        25,
      );

      // Attempting to reactivate revoked `cli-static` while 25 grants are active must be rejected.
      stepNow += 10_000;
      vi.setSystemTime(stepNow);
      const verifier = "z".repeat(64);
      const reactivateAuth = await t.fetch(
        `/oauth/authorize?${new URLSearchParams({
          response_type: "code",
          client_id: "cli-static",
          redirect_uri: "http://127.0.0.1:54325/callback",
          resource: RESOURCE_URL,
          scope: "read:profile",
          state: "st-over",
          code_challenge: await pkceS256Challenge(verifier),
          code_challenge_method: "S256",
        }).toString()}`,
        { method: "GET" },
      );
      expect(reactivateAuth.status).toBe(302);
      const overRef = new URL(
        reactivateAuth.headers.get("location") ?? "",
      ).searchParams.get("request");
      await expect(
        alice.action(api.gateway.oauth.decideConnection, {
          request: overRef ?? "",
          decision: { kind: "approve", scopes: ["read:profile"] },
        }),
      ).rejects.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });
});
