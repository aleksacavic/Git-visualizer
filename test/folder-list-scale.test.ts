// The folder screen's list on a large listing (Codex BR-6): it is built on the page, synchronously, so it must take one
// pass over the files, not one pass per folder; and the page refuses a listing larger than the scan's own tree limit
// before building anything, as the scan would refuse it.
import { describe, expect, it } from "vitest";
import { folderList, readListing, type Listing } from "../src/web/app/folders.ts";
import { GitHubError } from "../src/web/app/github/errors.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";
import type { TreeEntry } from "../src/web/app/github/tree.ts";

const oid = (n: number) => n.toString(16).padStart(40, "0");
const listing = (entries: TreeEntry[]): Listing => ({ entries, topFolders: [], rate: { limit: null, remaining: 5000, resetAt: null } });

describe("the folder list on a large listing (Codex BR-6)", () => {
  it("builds 10,000 top folders of one file each in one pass", () => {
    const entries: TreeEntry[] = [];
    for (let i = 0; i < 10_000; i++) entries.push({ path: `d${String(i).padStart(5, "0")}/sub/f.ts`, mode: "100644", type: "blob", oid: oid(i + 1), size: 10 });
    // Map iteration is the work the quadratic version repeated for every folder: count it.
    const proto = Map.prototype as unknown as Record<symbol, (...a: unknown[]) => unknown>;
    const iterate = proto[Symbol.iterator]!;
    let steps = 0;
    proto[Symbol.iterator] = function (this: Map<unknown, unknown>) {
      steps += this.size;
      return iterate.call(this);
    };
    const started = performance.now();
    let list;
    try {
      list = folderList([listing(entries), listing(entries)]);
    } finally {
      proto[Symbol.iterator] = iterate;
    }
    const ms = performance.now() - started;
    expect(list.folders).toHaveLength(10_000);
    expect(list.folders[42]).toMatchObject({ path: "d00042/", files: 1, bytes: 10, note: "code", children: [{ path: "d00042/sub/", files: 1, bytes: 10 }] });
    expect(steps).toBeLessThan(10 * 20_000); // a few passes over the files, never one per folder (that is 100 million)
    expect(ms).toBeLessThan(2_000);
  });

  it("refuses a listing with more entries than the scan's tree limit, as the scan would", async () => {
    const tree = Array.from({ length: LIMITS.treeEntries + 1 }, (_, i) => ({ path: `f${i}.ts`, mode: "100644", type: "blob", sha: oid(i + 1), size: 1 }));
    const fetch = async () => new Response(JSON.stringify({ sha: oid(1), tree, truncated: false }), { status: 200, headers: { "content-type": "application/json" } });
    const e = await readListing({ owner: "acme", repo: "shop", commit: oid(1), token: null, fetch }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GitHubError);
    expect(e).toMatchObject({ kind: "limit", limit: "tree-entries" });
  });
});
