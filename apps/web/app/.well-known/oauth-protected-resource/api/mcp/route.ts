import { handleMcpRequest } from "@/lib/mcp-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handleMcpRequest;
export const OPTIONS = handleMcpRequest;
export const POST = handleMcpRequest;
export const HEAD = handleMcpRequest;
