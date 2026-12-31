import {
  getOperationOutputFields,
  type OperationName,
} from "@turbotemplate/cli-contracts";

export type OutputFormat = "json" | "human";

export function parseOutputFormat(options: {
  json?: boolean;
  format?: string;
}): OutputFormat {
  if (options.json && options.format && options.format !== "json") {
    throw new Error("Cannot combine --json with --format human.");
  }
  if (options.format === undefined) {
    return "json";
  }
  if (options.format === "json" || options.format === "human") {
    return options.format;
  }
  throw new Error(
    `Unsupported format "${options.format}". Use "json" or "human".`,
  );
}

export function parseFieldSelection(
  raw: string | undefined,
  format: OutputFormat,
): string[] | undefined {
  if (raw === undefined) return undefined;
  if (format !== "json") {
    throw new Error("--fields can only be used with JSON output.");
  }
  const fields = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (fields.length === 0) {
    throw new Error("Provide at least one field name to --fields.");
  }
  const seen = new Set<string>();
  for (const field of fields) {
    if (!/^[A-Za-z0-9_]+$/.test(field)) {
      throw new Error(
        `Invalid field "${field}". Only top-level field names are supported.`,
      );
    }
    if (seen.has(field)) {
      throw new Error(`Duplicate field "${field}" in --fields.`);
    }
    seen.add(field);
  }
  return fields;
}

export function validateFieldsForOperation(
  operation: OperationName,
  fields?: readonly string[],
): void {
  if (!fields || fields.length === 0) return;
  const allowed = new Set(getOperationOutputFields(operation));
  for (const field of fields) {
    if (!allowed.has(field)) {
      throw new Error(
        `Field "${field}" is not defined on "${operation}" output.`,
      );
    }
  }
}

export function selectFields(data: unknown, fields?: string[]): unknown {
  if (!fields) return data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("--fields requires an object JSON response.");
  }
  const record = data as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const field of fields) {
    if (!Object.hasOwn(record, field)) {
      throw new Error(`Field "${field}" is not present in the response.`);
    }
    picked[field] = record[field];
  }
  return picked;
}

export function formatHumanRecord(value: unknown, indent = 0): string {
  const pad = " ".repeat(indent);
  if (value === null || value === undefined) {
    return `${pad}(none)\n`;
  }
  if (typeof value !== "object") {
    return `${pad}${String(value)}\n`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}(empty)\n`;
    return value
      .map((item, index) => {
        if (item && typeof item === "object") {
          return `${pad}[${index + 1}]\n${formatHumanRecord(item, indent + 2)}`;
        }
        return `${pad}- ${String(item)}\n`;
      })
      .join("");
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return `${pad}(empty)\n`;
  return entries
    .map(([key, entry]) => {
      if (entry && typeof entry === "object") {
        return `${pad}${key}:\n${formatHumanRecord(entry, indent + 2)}`;
      }
      return `${pad}${key}: ${entry === null || entry === undefined ? "(none)" : String(entry)}\n`;
    })
    .join("");
}

export function redactSecrets(message: string): string {
  return message
    .replace(/mcp_(?:oauth|refresh|pat)_[a-f0-9]+/gi, "[REDACTED_TOKEN]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]");
}
