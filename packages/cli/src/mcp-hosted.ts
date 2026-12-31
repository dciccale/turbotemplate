import { z } from "zod";
import { CliApiError, callGatewayDirect } from "./gateway-client";
import {
  createMcpHttpHandler,
  type McpAuthorizer,
  type McpHttpConfig,
} from "./mcp-http";
import { serviceUrlSchema } from "./network";

const gatewayAuthConfigSchema = z.strictObject({
  apiUrl: serviceUrlSchema,
  resourceUrl: serviceUrlSchema,
});

/**
 * Runtime-neutral authorizer (Node.js / Bun / Web Fetch) that forwards the
 * caller's bearer token directly to the Convex gateway.
 */
export function createGatewayMcpAuthorizer(raw: {
  apiUrl: string;
  resourceUrl: string;
}): McpAuthorizer {
  const config = gatewayAuthConfigSchema.parse(raw);
  const expectedResource = new URL(config.resourceUrl).href;

  return async ({ token, resource, signal }) => {
    if (
      resource !== expectedResource ||
      token.length > 512 ||
      !/^mcp_(?:oauth|pat)_[a-f0-9]{64}$/.test(token)
    ) {
      return { kind: "invalid_token" };
    }
    const credentials = {
      apiUrl: config.apiUrl,
      accessToken: token,
      resource: expectedResource,
      signal,
    };
    try {
      const status = await callGatewayDirect(
        "diagnostics.status",
        {},
        credentials,
      );
      return {
        kind: "authorized",
        status,
        client: {
          call: (name, input) => callGatewayDirect(name, input, credentials),
        },
      };
    } catch (error) {
      if (error instanceof CliApiError && error.code === "AUTH_REQUIRED") {
        return { kind: "invalid_token" };
      }
      throw new Error("Gateway authorization unavailable.");
    }
  };
}

export function createHostedMcpHandler(
  config: McpHttpConfig & { apiUrl: string },
) {
  const { apiUrl, ...httpConfig } = config;
  return createMcpHttpHandler(
    httpConfig,
    createGatewayMcpAuthorizer({
      apiUrl,
      resourceUrl: httpConfig.resourceUrl,
    }),
  );
}
