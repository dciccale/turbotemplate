import { createHostedMcpHandler } from "@turbotemplate/cli/mcp-hosted";

/**
 * Lazy initialization lets the marketing site build without MCP deployment
 * environment variables configured.
 */
export function createWebMcpRoute(
  environment: Record<string, string | undefined>,
) {
  let handler: ReturnType<typeof createHostedMcpHandler> | undefined;
  return async (request: Request): Promise<Response> => {
    if (!handler) {
      try {
        const resourceUrl = environment.MCP_RESOURCE_URL;
        const apiUrl = environment.MCP_API_URL;
        const authorizationServerUrl = environment.MCP_OAUTH_ISSUER ?? apiUrl;
        if (!resourceUrl || !apiUrl || !authorizationServerUrl) {
          throw new Error("Missing MCP configuration.");
        }
        if (new URL(resourceUrl).pathname !== "/api/mcp") {
          throw new Error("MCP_RESOURCE_URL must use the /api/mcp path.");
        }
        handler = createHostedMcpHandler({
          resourceUrl,
          apiUrl,
          authorizationServerUrl,
        });
      } catch {
        return Response.json(
          { error: { code: "MCP_UNAVAILABLE" } },
          { status: 503, headers: { "Cache-Control": "no-store" } },
        );
      }
    }
    return await handler.fetch(request);
  };
}

export const handleMcpRequest = createWebMcpRoute(process.env);
