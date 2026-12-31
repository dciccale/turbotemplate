export const OAUTH_ACCESS_PREFIX = "mcp_oauth_";
export const OAUTH_REFRESH_PREFIX = "mcp_refresh_";
export const PERSONAL_TOKEN_PREFIX = "mcp_pat_";

export function randomHex(bytes = 32): string {
  const buffer = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function pkceS256Challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export async function computeProposalDigest(payload: {
  userId: string;
  targetItemId: string;
  operationKind: "update" | "delete";
  baseRevision: number;
  requestJson: string;
}): Promise<string> {
  return await sha256Hex(JSON.stringify(payload));
}
