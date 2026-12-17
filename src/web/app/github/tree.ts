// A commit's tree from GitHub, checked against git itself (docs/architecture.md §5 "The tree", AR-2, AR-16).
//
// GitHub lists the tree as JSON: paths, modes, types, ids and blob sizes. From those entries every git tree object is
// rebuilt byte for byte (git's order, git's modes, UTF-8 names, raw ids) and hashed bottom-up; each folder's id, and
// the root's against the commit's tree, must match. So a name GitHub changed in any way (a replacement character,
// normalization, another valid name) or an entry it left out stops the scan: the browser never analyses a renamed
// file. A truncated listing is walked one subtree at a time, within the limits; a partial tree is never a scan.
import { sha1Hex } from "../../../core/hash.ts";
import { encodeText } from "../../../core/text.ts";
import type { Client } from "./client.ts";
import { GitHubError, limitError, NAMES_MESSAGE } from "./errors.ts";

/** A tree over the entry limit: the scan refuses it, and so does the folder screen before building its list. */
export const tooManyEntries = (max: number) => limitError("tree-entries", `This repository's tree has more than ${max} entries.`);

/** A folder GitHub won't list in full, even alone: the scan refuses it, and so does the folder screen (Codex BR-6). */
export const truncatedFolder = () => new GitHubError("truncated", "GitHub won't list one of this repository's folders in full, so it can't be scanned completely.");

/** One entry of the tree, as `git ls-tree -r` lists it: blobs (files, symlinks) and gitlinks (submodules). */
export type TreeEntry = { path: string; mode: string; type: "blob" | "commit"; oid: string; size: number | null };

type Node = { name: string; mode: string; type: "blob" | "tree" | "commit"; oid: string; size: number | null };

const OID = /^[0-9a-f]{40}$/;
const unexpected = () => new GitHubError("unexpected", "GitHub sent a file list in a shape UnderGit doesn't recognise.");
const names = () => new GitHubError("names", NAMES_MESSAGE);

/** The commit's whole tree in `git ls-tree -r` order, every folder checked against its git id. */
export async function readTree(client: Client, base: string, rootOid: string): Promise<TreeEntry[]> {
  const { limits } = client;
  const dirs = new Map<string, Map<string, Node>>([["", new Map()]]);
  const dirOid = new Map<string, string>([["", rootOid]]);
  const seen = new Set<string>();
  let requests = 0;

  const fetchTree = async (oid: string, recursive: boolean): Promise<{ tree: unknown[]; truncated: boolean }> => {
    // Every tree request after the first is a subtree request.
    if (requests > limits.subtreeRequests)
      throw limitError("subtree-requests", "GitHub lists this repository's tree only in parts, and it has more parts than the scan may fetch.");
    requests++;
    const j = await client.json(`${base}/git/trees/${oid}${recursive ? "?recursive=1" : ""}`, limits.metadataBytes);
    if (!isObject(j) || !Array.isArray(j["tree"]) || typeof j["truncated"] !== "boolean" || j["sha"] !== oid) throw unexpected();
    return { tree: j["tree"], truncated: j["truncated"] };
  };

  const add = (dir: string, list: unknown[], recursive: boolean): void => {
    const parsed: { full: string; parent: string; node: Node }[] = [];
    for (const e of list) {
      if (!isObject(e)) throw unexpected();
      const { path, mode, type, sha, size } = e;
      if (typeof path !== "string" || typeof mode !== "string" || !/^[0-7]{5,6}$/.test(mode) || typeof sha !== "string" || !OID.test(sha)) throw unexpected();
      if (type !== "blob" && type !== "tree" && type !== "commit") throw unexpected();
      if ((type === "tree") !== (mode === "040000" || mode === "40000") || (type === "commit") !== (mode === "160000")) throw unexpected();
      if (type === "blob" && (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0)) throw unexpected();
      const segs = path.split("/");
      if (!recursive && segs.length !== 1) throw unexpected();
      for (const s of segs) if (!faithful(s)) throw names();
      const full = dir === "" ? path : `${dir}/${path}`;
      if (full.split("/").length > limits.treeDepth) throw limitError("tree-depth", `This repository's folders are nested more than ${limits.treeDepth} deep.`);
      if (seen.has(full)) throw names(); // the same name twice
      seen.add(full);
      if (seen.size > limits.treeEntries) throw tooManyEntries(limits.treeEntries);
      const cut = full.lastIndexOf("/");
      const node: Node = { name: full.slice(cut + 1), mode: mode.replace(/^0+/, ""), type, oid: sha, size: type === "blob" ? (size as number) : null };
      parsed.push({ full, parent: cut === -1 ? "" : full.slice(0, cut), node });
      if (type === "tree") {
        dirs.set(full, new Map());
        dirOid.set(full, sha);
      }
    }
    for (const { parent, node } of parsed) {
      const children = dirs.get(parent);
      if (!children) throw unexpected(); // an entry in a folder GitHub didn't list
      if (children.has(node.name)) throw names();
      children.set(node.name, node);
    }
  };

  const load = async (dir: string, oid: string): Promise<void> => {
    const whole = await fetchTree(oid, true);
    if (!whole.truncated) return add(dir, whole.tree, true);
    const one = await fetchTree(oid, false);
    if (one.truncated) throw truncatedFolder();
    add(dir, one.tree, false);
    for (const child of [...dirs.get(dir)!.values()].filter((n) => n.type === "tree").sort(gitOrder)) await load(dir === "" ? child.name : `${dir}/${child.name}`, child.oid);
  };

  await load("", rootOid);
  verify(dirs, dirOid);
  const out: TreeEntry[] = [];
  const walk = (dir: string) => {
    for (const n of [...dirs.get(dir)!.values()].sort(gitOrder)) {
      const path = dir === "" ? n.name : `${dir}/${n.name}`;
      if (n.type === "tree") walk(path);
      else out.push({ path, mode: n.mode, type: n.type, oid: n.oid, size: n.size });
    }
  };
  walk("");
  return out;
}

/** Rebuilds every tree object from the deepest folder up and checks its id; the root's is the commit's tree. */
function verify(dirs: Map<string, Map<string, Node>>, dirOid: Map<string, string>): void {
  const order = [...dirs.keys()].sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const dir of order) {
    const nodes = [...dirs.get(dir)!.values()].sort(gitOrder);
    const parts: Uint8Array[] = [];
    let length = 0;
    for (const n of nodes) {
      const head = encodeText(`${n.mode} ${n.name}\0`);
      const id = hexBytes(n.oid);
      parts.push(head, id);
      length += head.length + id.length;
    }
    if (sha1Hex(encodeText(`tree ${length}\0`), ...parts) !== dirOid.get(dir)) throw names();
  }
}

const depth = (dir: string) => (dir === "" ? 0 : dir.split("/").length);

/** git's order of a tree's entries: by the bytes of the name, a folder's name read as if it ended in "/". */
function gitOrder(a: Node, b: Node): number {
  const x = encodeText(a.type === "tree" ? a.name + "/" : a.name);
  const y = encodeText(b.type === "tree" ? b.name + "/" : b.name);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

/** A name git could hold and JSON carried unchanged: no replacement character, no lone surrogate, no "." or "..". */
function faithful(name: string): boolean {
  if (name === "" || name === "." || name === ".." || name.includes("\0") || name.includes("\uFFFD")) return false;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = name.charCodeAt(i + 1);
      if (!(d >= 0xdc00 && d <= 0xdfff)) return false;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return false;
  }
  return true;
}

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
