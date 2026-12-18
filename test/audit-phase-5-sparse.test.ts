// Phase 5 audit, noted outside its range (docs/audits/phase-5.md): a sparse-checkout entry over the size caps was read
// in full from git before being marked too-large. Kept in its own file: it watches what is read from git.
import { describe, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";

const sizesRead: number[] = [];
vi.mock("../src/node/git.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/node/git.ts")>();
  return {
    ...real,
    readBlobs: (root: string, blobs: { oid: string; size: number }[]) => {
      for (const b of blobs) sizesRead.push(b.size);
      return real.readBlobs(root, blobs);
    },
  };
});

const { scan } = await import("../src/analyse/scan.ts");
const { makeRepo } = await import("./helpers/repo.ts");

describe("phase 5 audit: sparse entries", () => {
  it("a sparse entry over the size cap is not read from git", () => {
    const repo = makeRepo({ "package.json": "{}\n", "big.txt": "x".repeat(50_000), "small.ts": "export {};\n" });
    repo.commit("x");
    repo.git("update-index", "--skip-worktree", "big.txt", "small.ts");
    rmSync(join(repo.dir, "big.txt"));
    rmSync(join(repo.dir, "small.ts"));
    sizesRead.length = 0;
    const s = scan({ dir: repo.dir, maxFileBytes: 10_000 });
    expect(s.inventory.find((f) => f.path === "big.txt")?.status).toBe("too-large");
    expect(s.inventory.find((f) => f.path === "small.ts")?.status).toBe("ok");
    expect(sizesRead.length).toBeGreaterThan(0); // the spy must see the reads, or the next line proves nothing
    expect(sizesRead.filter((n) => n > 10_000)).toEqual([]);
  });
});
