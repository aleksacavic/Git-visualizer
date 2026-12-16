// Reading and writing gitviz's own files. A snapshot read back is checked against the schema before use, since it
// is a file on disk that anything could have changed (spec §3; Codex round 2: validate structures and sizes).
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Snapshot } from "./schema.ts";
import { SCHEMA_VERSION } from "./version.ts";

const MAX_SNAPSHOT_BYTES = 512 * 1024 * 1024;

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
}

export function readSnapshot(path: string): Snapshot {
  const size = statSync(path).size;
  if (size > MAX_SNAPSHOT_BYTES) throw new Error(`${path} is too large to be a gitviz snapshot.`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
  const version = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (version !== SCHEMA_VERSION)
    throw new Error(`${path} has snapshot schema ${JSON.stringify(version)}; this gitviz reads schema ${SCHEMA_VERSION}. Scan again with this version.`);
  const parsed = Snapshot.safeParse(raw);
  if (!parsed.success) throw new Error(`${path} is not a valid gitviz snapshot: ${parsed.error.issues[0]?.message ?? "unknown problem"}.`);
  return parsed.data;
}
