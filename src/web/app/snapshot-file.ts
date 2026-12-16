// Loading and downloading a `snapshot.json` (docs/architecture.md §6, AR-11). A file over 20 MB is refused before it
// is read; then it is parsed, checked against the size limits (values, arrays, strings, depth) and against the full
// snapshot schema of the supported version, before it is saved, shown or compared. Platform-free, so Node's tests can
// check it; the page gives the file.
import { checkSnapshot } from "../viewer/protocol.ts";
import type { Snapshot } from "../../core/schema.ts";

export const SNAPSHOT_FILE_MAX = 20 * 1024 * 1024;

export type Loaded = { ok: true; snapshot: Snapshot } | { ok: false; message: string };

/** Reads and checks a snapshot file. Messages are UnderGit's own: nothing of the file's content is repeated. */
export async function loadSnapshotFile(file: { size: number; text(): Promise<string> }): Promise<Loaded> {
  if (file.size > SNAPSHOT_FILE_MAX) return { ok: false, message: "That file is larger than 20 MB, so it wasn't read." };
  let value: unknown;
  try {
    value = JSON.parse(await file.text());
  } catch {
    return { ok: false, message: "That file isn't a snapshot: it isn't valid JSON." };
  }
  const checked = checkSnapshot(value);
  if (checked.ok) return { ok: true, snapshot: checked.snapshot };
  return { ok: false, message: checked.reason === "too-large"
    ? "That snapshot is too large to show."
    : "That file isn't a snapshot this version of UnderGit can read." };
}

/** The file's text, as the command line writes it. */
export function snapshotText(s: Snapshot): string {
  return JSON.stringify(s, null, 2) + "\n";
}

/** A file name from the repository's name and the commit, with anything but plain characters left out. */
export function snapshotFileName(repoName: string, commitSha: string | null): string {
  const name = repoName.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "").slice(0, 60) || "repository";
  const sha = commitSha && /^[0-9a-f]{7,40}$/.test(commitSha) ? `-${commitSha.slice(0, 7)}` : "";
  return `${name}${sha}.snapshot.json`;
}
