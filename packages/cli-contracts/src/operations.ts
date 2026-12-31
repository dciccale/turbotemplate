import { z } from "zod";
import {
  applyItemChangeInputSchema,
  applyItemChangeOutputSchema,
  cancelProposalInputSchema,
  cancelProposalOutputSchema,
  createItemInputSchema,
  getItemInputSchema,
  getProposalInputSchema,
  itemProposalDetailSchema,
  itemRecordSchema,
  listItemsInputSchema,
  listItemsOutputSchema,
  listProposalsInputSchema,
  listProposalsOutputSchema,
  prepareItemChangeInputSchema,
  summarizeItemsOutputSchema,
} from "./items";
import { type CliScope, scopeSchema } from "./scopes";

export const CONTRACT_VERSION = "1" as const;
export const CLI_BRAND = "turbotemplate";

export const diagnosticViewerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).nullable(),
});
export type DiagnosticViewer = z.infer<typeof diagnosticViewerSchema>;

export const viewerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});
export type Viewer = z.infer<typeof viewerSchema>;

export const operationAvailabilitySchema = z.discriminatedUnion("enabled", [
  z.object({ enabled: z.literal(true) }),
  z.object({
    enabled: z.literal(false),
    reason: z.literal("missing_scope"),
  }),
]);
export type OperationAvailability = z.infer<typeof operationAvailabilitySchema>;

export const cliStatusSchema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  viewer: diagnosticViewerSchema,
  auth: z.object({
    mechanism: z.enum(["oauth", "api_token"]),
    expiresAt: z.number().nullable(),
    scopes: z.array(scopeSchema),
  }),
  access: z.discriminatedUnion("status", [
    z.object({ status: z.literal("ready") }),
    z.object({
      status: z.literal("locked"),
      reason: z.literal("missing_scope"),
    }),
  ]),
  operations: z.array(
    z.object({
      name: z.string(),
      availability: operationAvailabilitySchema,
    }),
  ),
});
export type CliStatus = z.infer<typeof cliStatusSchema>;

export const profileSchema = z.object({
  viewer: viewerSchema,
  locale: z.enum(["en", "es"]).nullable(),
  theme: z.enum(["dark", "light", "system"]),
});
export type Profile = z.infer<typeof profileSchema>;

export const capabilitiesOutputSchema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  scopes: z.array(scopeSchema),
  operations: z.array(
    z.object({
      name: z.string(),
      requiredScopes: z.array(scopeSchema),
      readOnly: z.boolean(),
      destructive: z.boolean(),
      availability: operationAvailabilitySchema,
    }),
  ),
});
export type CapabilitiesOutput = z.infer<typeof capabilitiesOutputSchema>;

export type OperationAccess =
  | { kind: "diagnostic" }
  | { kind: "domain"; scope: CliScope }
  | { kind: "all_scopes"; scopes: readonly CliScope[] }
  | { kind: "any_scope"; scopes: readonly CliScope[] };

export type OperationRisk = {
  readOnly: boolean;
  destructive: boolean;
  idempotent: boolean;
  openWorld: boolean;
  approval: "none" | "exact_proposal";
};

function defineOperation<
  const Name extends string,
  I extends z.ZodType,
  O extends z.ZodType,
>(definition: {
  name: Name;
  title: string;
  description: string;
  exposeInMcp: boolean;
  input: I;
  output: O;
  access: OperationAccess;
  risk: OperationRisk;
}) {
  return {
    ...definition,
    request: z.strictObject({
      operation: z.literal(definition.name),
      input: definition.input,
    }),
  };
}

const emptyInputSchema = z.strictObject({}).default({});

export const operations = {
  "diagnostics.status": defineOperation({
    name: "diagnostics.status",
    title: "Gateway status",
    description:
      "Inspect the authenticated credential, granted scopes, and enabled operations.",
    exposeInMcp: false,
    input: emptyInputSchema,
    output: cliStatusSchema,
    access: { kind: "diagnostic" },
    risk: {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "viewer.get": defineOperation({
    name: "viewer.get",
    title: "Get viewer",
    description:
      "Read the authenticated user identifier (and display name when read:profile is granted).",
    exposeInMcp: false,
    input: emptyInputSchema,
    output: diagnosticViewerSchema,
    access: { kind: "diagnostic" },
    risk: {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "profile.get": defineOperation({
    name: "profile.get",
    title: "Get profile",
    description:
      "Read the authenticated account profile, language preference, and theme.",
    exposeInMcp: true,
    input: emptyInputSchema,
    output: profileSchema,
    access: { kind: "domain", scope: "read:profile" },
    risk: {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "profile.getCapabilities": defineOperation({
    name: "profile.getCapabilities",
    title: "Get capabilities",
    description:
      "List gateway operations, required scopes, and current access for this credential.",
    exposeInMcp: true,
    input: emptyInputSchema,
    output: capabilitiesOutputSchema,
    access: { kind: "domain", scope: "read:profile" },
    risk: {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "items.list": defineOperation({
    name: "items.list",
    title: "List items",
    description:
      "List owned workspace items with optional status filter and bounded cursor pagination.",
    exposeInMcp: true,
    input: listItemsInputSchema,
    output: listItemsOutputSchema,
    access: { kind: "domain", scope: "read:items" },
    risk: {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "items.get": defineOperation({
    name: "items.get",
    title: "Get item",
    description:
      "Read one owned workspace item by ID, including its current revision.",
    exposeInMcp: true,
    input: getItemInputSchema,
    output: itemRecordSchema,
    access: { kind: "domain", scope: "read:items" },
    risk: {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "items.summarize": defineOperation({
    name: "items.summarize",
    title: "Summarize items",
    description:
      "Compute bounded status counts, priority counts, and the five most recently updated items.",
    exposeInMcp: true,
    input: emptyInputSchema,
    output: summarizeItemsOutputSchema,
    access: { kind: "domain", scope: "read:items" },
    risk: {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "items.create": defineOperation({
    name: "items.create",
    title: "Create item",
    description:
      "Directly create a new workspace item owned by the authenticated user.",
    exposeInMcp: true,
    input: createItemInputSchema,
    output: itemRecordSchema,
    access: { kind: "domain", scope: "write:items" },
    risk: {
      readOnly: false,
      destructive: false,
      idempotent: false,
      openWorld: false,
      approval: "none",
    },
  }),
  "items.prepareChange": defineOperation({
    name: "items.prepareChange",
    title: "Prepare item change proposal",
    description:
      "Prepare a reviewable update or delete proposal for an owned item. Checks the expected revision and returns a server-computed preview and approval digest without modifying the item.",
    exposeInMcp: true,
    input: prepareItemChangeInputSchema,
    output: itemProposalDetailSchema,
    access: { kind: "all_scopes", scopes: ["read:items", "write:items"] },
    risk: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "items.getProposal": defineOperation({
    name: "items.getProposal",
    title: "Get item change proposal",
    description:
      "Read a saved item change proposal, its preview diff, and its exact approval digest.",
    exposeInMcp: true,
    input: getProposalInputSchema,
    output: itemProposalDetailSchema,
    access: { kind: "all_scopes", scopes: ["read:items", "write:items"] },
    risk: {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "items.applyChange": defineOperation({
    name: "items.applyChange",
    title: "Apply item change proposal",
    description:
      "Apply a prepared item change proposal using its exact approval digest. Verifies the target revision atomically. Deletes require confirm=true.",
    exposeInMcp: true,
    input: applyItemChangeInputSchema,
    output: applyItemChangeOutputSchema,
    access: { kind: "all_scopes", scopes: ["read:items", "write:items"] },
    risk: {
      readOnly: false,
      destructive: true,
      idempotent: true,
      openWorld: false,
      approval: "exact_proposal",
    },
  }),
  "proposals.list": defineOperation({
    name: "proposals.list",
    title: "List item proposals",
    description:
      "List saved item change proposals for this account, newest first.",
    exposeInMcp: true,
    input: listProposalsInputSchema,
    output: listProposalsOutputSchema,
    access: { kind: "all_scopes", scopes: ["read:items", "write:items"] },
    risk: {
      readOnly: true,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
  "proposals.cancel": defineOperation({
    name: "proposals.cancel",
    title: "Cancel item proposal",
    description: "Cancel a pending item change proposal.",
    exposeInMcp: true,
    input: cancelProposalInputSchema,
    output: cancelProposalOutputSchema,
    access: { kind: "all_scopes", scopes: ["read:items", "write:items"] },
    risk: {
      readOnly: false,
      destructive: false,
      idempotent: true,
      openWorld: false,
      approval: "none",
    },
  }),
} as const;

export type OperationName = keyof typeof operations;
export type OperationInput<N extends OperationName> = z.input<
  (typeof operations)[N]["input"]
>;
export type OperationParsedInput<N extends OperationName> = z.output<
  (typeof operations)[N]["input"]
>;
export type OperationOutput<N extends OperationName> = z.output<
  (typeof operations)[N]["output"]
>;

export const operationNames = Object.keys(operations) as OperationName[];

export const gatewayEnvelopeSchema = z.strictObject({
  operation: z.string().min(1),
  input: z.unknown().default({}),
});

export const gatewayRequestSchema = z.discriminatedUnion("operation", [
  operations["diagnostics.status"].request,
  operations["viewer.get"].request,
  operations["profile.get"].request,
  operations["profile.getCapabilities"].request,
  operations["items.list"].request,
  operations["items.get"].request,
  operations["items.summarize"].request,
  operations["items.create"].request,
  operations["items.prepareChange"].request,
  operations["items.getProposal"].request,
  operations["items.applyChange"].request,
  operations["proposals.list"].request,
  operations["proposals.cancel"].request,
]);
export type GatewayRequest = z.infer<typeof gatewayRequestSchema>;

export const gatewayErrorSchema = z.object({
  ok: z.literal(false),
  requestId: z.string(),
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

export function gatewaySuccessSchema<T extends z.ZodType>(data: T) {
  return z.object({
    ok: z.literal(true),
    requestId: z.string(),
    data,
  });
}

export function getOperationAvailability(
  access: OperationAccess,
  scopes: readonly CliScope[],
): OperationAvailability {
  switch (access.kind) {
    case "diagnostic":
      return { enabled: true };
    case "domain":
      return scopes.includes(access.scope)
        ? { enabled: true }
        : { enabled: false, reason: "missing_scope" };
    case "all_scopes":
      return access.scopes.every((scope) => scopes.includes(scope))
        ? { enabled: true }
        : { enabled: false, reason: "missing_scope" };
    case "any_scope":
      return access.scopes.some((scope) => scopes.includes(scope))
        ? { enabled: true }
        : { enabled: false, reason: "missing_scope" };
    default: {
      const exhaustive: never = access;
      return exhaustive;
    }
  }
}

export function requiredScopesForAccess(access: OperationAccess): CliScope[] {
  switch (access.kind) {
    case "diagnostic":
      return [];
    case "domain":
      return [access.scope];
    case "all_scopes":
    case "any_scope":
      return [...access.scopes];
    default: {
      const exhaustive: never = access;
      return exhaustive;
    }
  }
}

export function getOperationOutputFields(
  operation: OperationName,
): readonly string[] {
  const schema = operations[operation].output;
  if ("shape" in schema && schema.shape && typeof schema.shape === "object") {
    return Object.keys(schema.shape);
  }
  return [];
}

export function mcpToolPrefix(brand = CLI_BRAND): string {
  const sanitized = brand
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return sanitized || "app";
}

/**
 * Derives an RFC 3986-compliant URI scheme (`^[a-z][a-z0-9+.-]*$`) for MCP resources.
 */
export function mcpResourceScheme(brand = CLI_BRAND): string {
  const normalized = brand
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalized) return "app";
  return /^[a-z]/.test(normalized) ? normalized : `app-${normalized}`;
}

export function toMcpToolName(
  operation: OperationName,
  brand = CLI_BRAND,
): string {
  const slug = operation
    .replaceAll(".", "_")
    .replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  return `${mcpToolPrefix(brand)}_${slug}`;
}
