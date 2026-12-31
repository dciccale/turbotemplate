import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type {
  CliStatus,
  OperationInput,
  OperationName,
  OperationOutput,
} from "@turbotemplate/cli-contracts";
import {
  CliApiError,
  type ClientOptions,
  callGatewayDirect,
  resolveClientCredentials,
} from "./api";
import { createTemplateMcpServer, type McpOperationClient } from "./mcp-server";

/**
 * Binds an MCP stdio session to the initial API URL and authenticated account.
 * Explicit tokens and API tokens stay pinned in memory; OAuth sessions allow
 * refresh rotation only for the same client, resource, and account ID.
 */
export async function createBoundStdioClient(
  options: ClientOptions = {},
): Promise<{ status: CliStatus; client: McpOperationClient }> {
  const initial = await resolveClientCredentials(options);
  const status = await callGatewayDirect(
    "diagnostics.status",
    {},
    {
      apiUrl: initial.apiUrl,
      accessToken: initial.accessToken,
      resource: initial.resource,
      signal: options.signal,
    },
  );
  if (status.access.status === "locked") {
    throw new CliApiError(
      "SCOPE_REQUIRED",
      "Credential has no active domain scopes. Run `status` to inspect access.",
    );
  }

  const boundApiUrl = initial.apiUrl;
  const boundResource = initial.resource;
  const boundSource = initial.source;
  const boundClientId = initial.oauthClientId;
  const boundViewerId = status.viewer.id;
  let lastVerifiedToken = initial.accessToken;

  const client: McpOperationClient = {
    async call<N extends OperationName>(
      name: N,
      input: OperationInput<N>,
    ): Promise<OperationOutput<N>> {
      if (boundSource !== "oauth") {
        return await callGatewayDirect(name, input, {
          apiUrl: boundApiUrl,
          accessToken: lastVerifiedToken,
          resource: boundResource,
          signal: options.signal,
        });
      }

      const current = await resolveClientCredentials({
        ...options,
        apiUrl: boundApiUrl,
        resource: boundResource,
      });
      if (
        current.source !== "oauth" ||
        current.apiUrl !== boundApiUrl ||
        current.oauthClientId !== boundClientId ||
        current.resource !== boundResource
      ) {
        throw new CliApiError(
          "AUTH_REQUIRED",
          "Saved CLI credentials changed. Restart the MCP server to reconnect.",
        );
      }

      if (current.accessToken !== lastVerifiedToken) {
        const viewer = await callGatewayDirect(
          "viewer.get",
          {},
          {
            apiUrl: boundApiUrl,
            accessToken: current.accessToken,
            resource: boundResource,
            signal: options.signal,
          },
        );
        if (viewer.id !== boundViewerId) {
          throw new CliApiError(
            "AUTH_REQUIRED",
            "Authenticated account changed. Restart the MCP server to reconnect.",
          );
        }
        lastVerifiedToken = current.accessToken;
      }

      return await callGatewayDirect(name, input, {
        apiUrl: boundApiUrl,
        accessToken: current.accessToken,
        resource: boundResource,
        signal: options.signal,
      });
    },
  };

  return { status, client };
}

export async function serveMcpStdio(options: ClientOptions = {}) {
  const { status, client } = await createBoundStdioClient(options);
  serveStdio(() => createTemplateMcpServer(status, client));
}
