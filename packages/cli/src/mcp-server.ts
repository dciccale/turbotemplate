import { McpServer } from "@modelcontextprotocol/server";
import {
  CLI_BRAND,
  type CliStatus,
  mcpResourceScheme,
  type OperationInput,
  type OperationName,
  type OperationOutput,
  operationNames,
  operations,
  toMcpToolName,
} from "@turbotemplate/cli-contracts";
import { CliApiError } from "./gateway-client";

export type McpOperationClient = {
  call: <N extends OperationName>(
    name: N,
    input: OperationInput<N>,
  ) => Promise<OperationOutput<N>>;
};

export function toPublicMcpError(error: unknown): Error {
  if (error instanceof CliApiError) {
    return new Error(error.message);
  }
  return new Error("Operation could not be completed.");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Canonical MCP server factory shared by stdio and hosted HTTP transports.
 * Auto-registers every enabled contract operation and bounded resources.
 */
export function createTemplateMcpServer(
  status: CliStatus,
  client: McpOperationClient,
  brand = CLI_BRAND,
): McpServer {
  const isEnabled = (name: OperationName) =>
    status.operations.some(
      (entry) => entry.name === name && entry.availability.enabled,
    );
  const resourceScheme = mcpResourceScheme(brand);

  const server = new McpServer({
    name: brand,
    title: brand,
    version: "0.1.0",
  });

  for (const name of operationNames) {
    const op = operations[name];
    if (!op.exposeInMcp || !isEnabled(name)) continue;

    server.registerTool(
      toMcpToolName(name, brand),
      {
        title: op.title,
        description: op.description,
        inputSchema: op.input,
        outputSchema: op.output,
        annotations: {
          readOnlyHint: op.risk.readOnly,
          destructiveHint: op.risk.destructive,
          idempotentHint: op.risk.idempotent,
          openWorldHint: op.risk.openWorld,
        },
      },
      async (rawInput: unknown) => {
        try {
          const parsed = op.input.parse(rawInput);
          const result = await client.call(
            name,
            parsed as OperationInput<typeof name>,
          );
          return {
            content: [{ type: "text" as const, text: JSON.stringify(result) }],
            ...(isPlainRecord(result) ? { structuredContent: result } : {}),
          };
        } catch (error) {
          throw toPublicMcpError(error);
        }
      },
    );
  }

  server.registerResource(
    "capabilities",
    `${resourceScheme}://capabilities`,
    {
      mimeType: "application/json",
      description:
        "Capability snapshot from connection setup. Each operation rechecks live access.",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify({
            contractVersion: status.contractVersion,
            scopes: status.auth.scopes,
            operations: status.operations
              .filter((entry) => entry.availability.enabled)
              .map((entry) => entry.name),
          }),
        },
      ],
    }),
  );

  if (isEnabled("items.list")) {
    server.registerResource(
      "recent-items",
      `${resourceScheme}://items/recent`,
      {
        mimeType: "application/json",
        description:
          "Up to 10 recently updated owned items. Personal data; do not share-cache.",
      },
      async (uri) => {
        try {
          const data = await client.call("items.list", { limit: 10 });
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: "application/json",
                text: JSON.stringify(data),
              },
            ],
          };
        } catch (error) {
          throw toPublicMcpError(error);
        }
      },
    );
  }

  return server;
}
