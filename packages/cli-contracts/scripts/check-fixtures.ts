import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  CONTRACT_VERSION,
  operationNames,
  operations,
  requiredScopesForAccess,
} from "../src/operations";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixturePath = resolve(root, "fixtures/operations.json");

function buildSnapshot() {
  return {
    contractVersion: CONTRACT_VERSION,
    operations: Object.fromEntries(
      operationNames.map((name) => {
        const op = operations[name];
        return [
          name,
          {
            exposeInMcp: op.exposeInMcp,
            requiredScopes: requiredScopesForAccess(op.access),
            risk: op.risk,
            inputSchema: z.toJSONSchema(op.input),
            outputSchema: z.toJSONSchema(op.output),
          },
        ];
      }),
    ),
  };
}

const serialized = `${JSON.stringify(buildSnapshot(), null, 2)}\n`;
if (process.argv.includes("--write")) {
  await mkdir(dirname(fixturePath), { recursive: true });
  await writeFile(fixturePath, serialized, "utf8");
  console.info(`Updated contract fixture: ${fixturePath}`);
} else {
  const existing = await readFile(fixturePath, "utf8").catch(() => null);
  if (existing !== serialized) {
    throw new Error(
      "CLI contract fixture is out of date. Run `bun run --filter @turbotemplate/cli-contracts fixtures:update`.",
    );
  }
  console.info("CLI contract fixtures match current definitions.");
}
