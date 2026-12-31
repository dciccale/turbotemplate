import { z } from "zod";

export const scopeSchema = z.enum([
  "read:profile",
  "read:items",
  "write:items",
]);

export type CliScope = z.infer<typeof scopeSchema>;

export const ALL_SCOPES: readonly CliScope[] = scopeSchema.options;
export const DEFAULT_OAUTH_SCOPES: readonly CliScope[] = [
  "read:profile",
  "read:items",
];
