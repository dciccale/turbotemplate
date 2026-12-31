import { createMcpHandler } from "@modelcontextprotocol/server";
import {
  ALL_SCOPES,
  CLI_BRAND,
  type CliStatus,
} from "@turbotemplate/cli-contracts";
import { z } from "zod";
import { createTemplateMcpServer, type McpOperationClient } from "./mcp-server";
import { readBoundedBytes, serviceUrlSchema } from "./network";

const httpConfigSchema = z.strictObject({
  resourceUrl: serviceUrlSchema,
  authorizationServerUrl: serviceUrlSchema,
  allowedOrigins: z
    .array(serviceUrlSchema.refine((value) => new URL(value).pathname === "/"))
    .default([]),
  maxRequestBytes: z.number().int().min(1).max(1_048_576).default(65_536),
  maxResponseBytes: z.number().int().min(1).max(10_485_760).default(1_048_576),
  requestTimeoutMs: z.number().int().min(1).max(60_000).default(10_000),
  maxConcurrentRequests: z.number().int().min(1).max(100).default(10),
});

export type McpHttpConfig = z.input<typeof httpConfigSchema>;

export type McpAuthorization =
  | { kind: "authorized"; status: CliStatus; client: McpOperationClient }
  | { kind: "invalid_token" };

export type McpAuthorizer = (input: {
  token: string;
  resource: string;
  signal: AbortSignal;
}) => Promise<McpAuthorization>;

class HttpBoundaryError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

/**
 * Stateless Web Request/Response HTTP boundary for remote MCP hosts.
 * Exposes RFC 9728 OAuth protected-resource metadata and enforces size, origin,
 * timeout, and concurrency limits.
 */
export function createMcpHttpHandler(
  input: McpHttpConfig,
  authorize: McpAuthorizer,
) {
  const config = httpConfigSchema.parse(input);
  const resource = new URL(config.resourceUrl);
  const metadataUrl = new URL(
    `/.well-known/oauth-protected-resource${resource.pathname === "/" ? "" : resource.pathname}`,
    resource.origin,
  );
  const allowedOrigins = new Set(
    config.allowedOrigins.map((value) => new URL(value).origin),
  );
  let activeRequests = 0;

  return {
    metadataUrl: metadataUrl.href,
    async fetch(request: Request): Promise<Response> {
      const requestId = crypto.randomUUID();
      const origin = request.headers.get("origin");
      const headers = new Headers({
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Request-Id": requestId,
        Vary: "Origin",
      });
      const jsonError = (status: number, code: string) =>
        Response.json({ error: { code }, requestId }, { status, headers });

      if (origin && !allowedOrigins.has(origin)) {
        return jsonError(403, "ORIGIN_DENIED");
      }
      if (origin) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set(
          "Access-Control-Expose-Headers",
          "WWW-Authenticate, X-Request-Id, Retry-After, MCP-Protocol-Version",
        );
      }

      const url = new URL(request.url);
      if (url.origin !== resource.origin) return jsonError(421, "HOST_DENIED");
      if (url.search) return jsonError(400, "QUERY_NOT_SUPPORTED");
      if (
        url.pathname !== resource.pathname &&
        url.pathname !== metadataUrl.pathname
      ) {
        return jsonError(404, "NOT_FOUND");
      }

      if (request.method === "OPTIONS") {
        const requestedHeaders = (
          request.headers.get("access-control-request-headers") ?? ""
        )
          .split(",")
          .map((value) => value.trim().toLowerCase())
          .filter(Boolean);
        if (
          requestedHeaders.some(
            (value) =>
              ![
                "authorization",
                "content-type",
                "mcp-protocol-version",
                "mcp-session-id",
              ].includes(value) && !/^mcp-param-[a-z0-9-]+$/.test(value),
          )
        ) {
          return jsonError(403, "HEADERS_DENIED");
        }
        headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        headers.set(
          "Access-Control-Allow-Headers",
          requestedHeaders.join(", "),
        );
        return new Response(null, { status: 204, headers });
      }

      if (url.pathname === metadataUrl.pathname && request.method === "GET") {
        return Response.json(
          {
            resource: resource.href,
            authorization_servers: [config.authorizationServerUrl],
            scopes_supported: [...ALL_SCOPES],
            bearer_methods_supported: ["header"],
            resource_name: CLI_BRAND,
          },
          { headers },
        );
      }

      if (url.pathname !== resource.pathname || request.method !== "POST") {
        headers.set(
          "Allow",
          url.pathname === metadataUrl.pathname
            ? "GET, OPTIONS"
            : "POST, OPTIONS",
        );
        return jsonError(405, "METHOD_NOT_ALLOWED");
      }

      const bearerMatch = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(
        request.headers.get("authorization") ?? "",
      );
      const token = bearerMatch?.[1];
      if (!token) {
        headers.set(
          "WWW-Authenticate",
          `Bearer resource_metadata="${metadataUrl.href}"`,
        );
        return jsonError(401, "AUTH_REQUIRED");
      }

      const contentType = request.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase();
      if (contentType !== "application/json") {
        return jsonError(415, "JSON_REQUIRED");
      }

      if (activeRequests >= config.maxConcurrentRequests) {
        headers.set("Retry-After", "1");
        return jsonError(429, "CONCURRENCY_LIMIT");
      }

      const timeoutController = new AbortController();
      const signal = AbortSignal.any([
        request.signal,
        timeoutController.signal,
      ]);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let detachAbort = () => {};
      const cancelled = new Promise<never>((_, reject) => {
        const onAbort = () =>
          reject(new HttpBoundaryError(504, "REQUEST_TIMEOUT"));
        signal.addEventListener("abort", onAbort, { once: true });
        detachAbort = () => signal.removeEventListener("abort", onAbort);
        if (signal.aborted) onAbort();
        timer = setTimeout(
          () => timeoutController.abort(),
          config.requestTimeoutMs,
        );
      });

      activeRequests += 1;
      const work = (async () => {
        let bytes: Uint8Array<ArrayBuffer>;
        try {
          bytes = await readBoundedBytes(
            request.body,
            config.maxRequestBytes,
            signal,
          );
        } catch (cause) {
          if (signal.aborted) {
            throw new HttpBoundaryError(504, "REQUEST_TIMEOUT");
          }
          throw cause instanceof HttpBoundaryError
            ? cause
            : new HttpBoundaryError(413, "REQUEST_TOO_LARGE");
        }
        let parsedBody: unknown;
        try {
          parsedBody = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          throw new HttpBoundaryError(400, "INVALID_JSON");
        }
        signal.throwIfAborted();

        const access = await authorize({
          token,
          resource: resource.href,
          signal,
        });
        signal.throwIfAborted();
        if (access.kind === "invalid_token") {
          headers.set(
            "WWW-Authenticate",
            `Bearer error="invalid_token", resource_metadata="${metadataUrl.href}"`,
          );
          return jsonError(401, "AUTH_REQUIRED");
        }
        if (access.status.access.status === "locked") {
          return jsonError(403, "SCOPE_REQUIRED");
        }

        const handler = createMcpHandler(
          () => createTemplateMcpServer(access.status, access.client),
          { legacy: "stateless", maxSubscriptions: 0 },
        );
        try {
          const response = await handler.fetch(
            new Request(request.url, {
              method: "POST",
              headers: request.headers,
              body: bytes,
              signal,
            }),
            { parsedBody },
          );
          let responseBytes: Uint8Array<ArrayBuffer>;
          try {
            responseBytes = await readBoundedBytes(
              response.body,
              config.maxResponseBytes,
              signal,
            );
          } catch {
            throw new HttpBoundaryError(502, "RESPONSE_TOO_LARGE");
          }
          const responseHeaders = new Headers(response.headers);
          headers.forEach((value, name) => {
            responseHeaders.set(name, value);
          });
          return new Response(responseBytes.length ? responseBytes : null, {
            status: response.status,
            headers: responseHeaders,
          });
        } finally {
          await handler.close();
        }
      })().finally(() => {
        activeRequests -= 1;
      });

      try {
        return await Promise.race([work, cancelled]);
      } catch (cause) {
        if (cause instanceof HttpBoundaryError) {
          return jsonError(cause.status, cause.code);
        }
        return jsonError(503, "MCP_UNAVAILABLE");
      } finally {
        clearTimeout(timer);
        detachAbort();
      }
    },
  };
}
