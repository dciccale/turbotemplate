import { handleMcpRequest } from "@/lib/mcp-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const GET = handleMcpRequest;
export const POST = handleMcpRequest;
export const DELETE = handleMcpRequest;
export const OPTIONS = handleMcpRequest;
export const HEAD = handleMcpRequest;
export const PUT = handleMcpRequest;
export const PATCH = handleMcpRequest;
