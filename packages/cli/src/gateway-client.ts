import {
  gatewayErrorSchema,
  gatewaySuccessSchema,
  type OperationInput,
  type OperationName,
  type OperationOutput,
  operations,
} from "@turbotemplate/cli-contracts";
import type { z } from "zod";
import { gatewayFetch, readBoundedJson, serviceUrlSchema } from "./network";

export class CliApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(`${message} (${code}${requestId ? `, request ${requestId}` : ""})`);
  }
}

async function parseGatewayResponse<T>(
  response: Response,
  schema: z.ZodType<T>,
): Promise<T> {
  const body = await readBoundedJson(response);
  const failure = gatewayErrorSchema.safeParse(body);
  if (failure.success) {
    const retryHeader = response.headers.get("retry-after");
    const retryAfterSeconds =
      retryHeader && /^\d+$/.test(retryHeader.trim())
        ? Number(retryHeader.trim())
        : undefined;
    throw new CliApiError(
      failure.data.error.code,
      failure.data.error.message,
      failure.data.requestId,
      retryAfterSeconds,
    );
  }
  if (!response.ok) {
    throw new CliApiError(
      "GATEWAY_HTTP_ERROR",
      `Gateway request failed with HTTP ${response.status}.`,
    );
  }
  const success = gatewaySuccessSchema(schema).safeParse(body);
  if (!success.success) {
    throw new CliApiError(
      "CONTRACT_MISMATCH",
      "Gateway response did not match the CLI contract.",
    );
  }
  return success.data.data;
}

/**
 * Runtime-neutral gateway caller using only Web Fetch APIs.
 * Shared by the hosted Node.js MCP endpoint and the Bun CLI.
 */
export async function callGatewayDirect<N extends OperationName>(
  name: N,
  input: OperationInput<N>,
  credentials: {
    apiUrl: string;
    accessToken: string;
    resource?: string;
    signal?: AbortSignal;
  },
): Promise<OperationOutput<N>> {
  const op = operations[name];
  const parsedInput = op.input.parse(input);
  const apiUrl = serviceUrlSchema.parse(credentials.apiUrl);
  const response = await gatewayFetch(
    `${apiUrl}/gateway/v1`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        "Content-Type": "application/json",
        ...(credentials.resource
          ? { "X-MCP-Resource": credentials.resource }
          : {}),
      },
      body: JSON.stringify({ operation: name, input: parsedInput }),
      signal: credentials.signal,
    },
    { retryRead: op.risk.readOnly },
  );
  const schema: z.ZodType = op.output;
  return (await parseGatewayResponse(response, schema)) as OperationOutput<N>;
}
