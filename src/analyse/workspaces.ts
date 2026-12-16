// Workspaces: every folder with its own package.json that is part of the project (not vendored, generated or test
// data). Each file belongs to the nearest one. The root counts as "." whether or not it has a package.json.
import type { FileEntry } from "../schema.ts";

export type Workspace = { dir: string; manifest: string | null };

export function findWorkspaces(inventory: Pick<FileEntry, "path" | "category">[]): Workspace[] {
  const ws: Workspace[] = inventory
    .filter((f) => f.category === "config" && (f.path === "package.json" || f.path.endsWith("/package.json")))
    .map((f) => ({ dir: f.path === "package.json" ? "." : f.path.slice(0, -"/package.json".length), manifest: f.path }));
  if (!ws.some((w) => w.dir === ".")) ws.push({ dir: ".", manifest: null });
  return ws.sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
}

export function workspaceOf(path: string, workspaces: Workspace[]): string {
  let best = ".";
  for (const w of workspaces) if (w.dir !== "." && path.startsWith(w.dir + "/") && w.dir.length > best.length) best = w.dir;
  return best;
}

/** Path relative to its workspace folder. */
export function withinWorkspace(path: string, ws: string): string {
  return ws === "." ? path : path.slice(ws.length + 1);
}
