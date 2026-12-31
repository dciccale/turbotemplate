import { describe, expect, it } from "vitest";
import {
  ALL_SCOPES,
  gatewayRequestSchema,
  getOperationAvailability,
  getOperationOutputFields,
  mcpResourceScheme,
  mcpToolPrefix,
  operationNames,
  operations,
  toMcpToolName,
} from "../src";

describe("@turbotemplate/cli-contracts", () => {
  it("parses valid gateway requests for every operation", () => {
    const sample = gatewayRequestSchema.parse({
      operation: "items.list",
      input: { limit: 10 },
    });
    expect(sample.operation).toBe("items.list");
    if (sample.operation === "items.list") {
      expect(sample.input.limit).toBe(10);
    }
  });

  it("rejects empty update patches", () => {
    const result = operations["items.prepareChange"].input.safeParse({
      idempotencyKey: "12345678-abcd",
      change: {
        kind: "update",
        itemId: "item-1",
        expectedRevision: 1,
        patch: {},
      },
    });
    expect(result.success).toBe(false);
  });

  it("computes scope availability for every operation", () => {
    expect(
      getOperationAvailability(operations["diagnostics.status"].access, []),
    ).toEqual({ enabled: true });
    expect(
      getOperationAvailability(operations["items.list"].access, [
        "read:profile",
      ]),
    ).toEqual({ enabled: false, reason: "missing_scope" });
    expect(
      getOperationAvailability(operations["items.list"].access, ["read:items"]),
    ).toEqual({ enabled: true });
    // write:items alone permits direct creation, not reading existing items through proposals.
    expect(
      getOperationAvailability(operations["items.create"].access, [
        "write:items",
      ]),
    ).toEqual({ enabled: true });
    for (const proposalOp of [
      "items.prepareChange",
      "items.getProposal",
      "items.applyChange",
      "proposals.list",
      "proposals.cancel",
    ] as const) {
      expect(
        getOperationAvailability(operations[proposalOp].access, [
          "write:items",
        ]),
      ).toEqual({ enabled: false, reason: "missing_scope" });
      expect(
        getOperationAvailability(operations[proposalOp].access, [
          "read:items",
          "write:items",
        ]),
      ).toEqual({ enabled: true });
    }
    for (const name of operationNames) {
      expect(
        getOperationAvailability(operations[name].access, ALL_SCOPES),
      ).toEqual({ enabled: true });
    }
  });

  it("normalizes project brand names into safe MCP tool prefixes and RFC 3986 resource schemes", () => {
    expect(mcpToolPrefix("my-cool.app")).toBe("my_cool_app");
    expect(toMcpToolName("items.prepareChange", "my-app")).toBe(
      "my_app_items_prepare_change",
    );
    const schemeRegex = /^[a-z][a-z0-9+.-]*$/;
    for (const brand of [
      "turbotemplate",
      "my_app",
      "123app",
      "123_my_app",
      "my.app",
      "___",
    ]) {
      expect(mcpResourceScheme(brand)).toMatch(schemeRegex);
    }
    expect(mcpResourceScheme("my_app")).toBe("my-app");
    expect(mcpResourceScheme("123app")).toBe("app-123app");
    expect(getOperationOutputFields("items.create")).toContain("id");
    expect(getOperationOutputFields("items.create")).not.toContain("itemId");
  });
});
