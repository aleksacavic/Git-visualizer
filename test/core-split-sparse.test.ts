// test/audit-phase-5-sparse.test.ts watches what is read from git by mocking src/git.ts. Since the core split, the
// command line's gathering (src/node/files.ts) imports src/node/git.ts, which that mock no longer reaches, so the old
// test passes without seeing a read. This is the same check, through the module that now does the reading, and it
// makes sure reads were seen at all.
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

const { scan } = await import("../src/node/scan.ts");
const { makeRepo } = await import("./helpers/repo.ts");

describe("phase 5 audit, after the core split: sparse entries", () => {
  it("a sparse entry over the size cap is not read from git; the one within it is", () => {
    const repo = makeRepo({ "package.json": "{}\n", "big.txt": "x".repeat(50_000), "small.ts": "export {};\n" });
    repo.commit("x");
    repo.git("update-index", "--skip-worktree", "big.txt", "small.ts");
    rmSync(join(repo.dir, "big.txt"));
    rmSync(join(repo.dir, "small.ts"));
    sizesRead.length = 0;
    const s = scan({ dir: repo.dir, maxFileBytes: 10_000 });
    expect(s.inventory.find((f) => f.path === "big.txt")?.status).toBe("too-large");
    expect(s.inventory.find((f) => f.path === "small.ts")?.status).toBe("ok");
    expect(sizesRead).toContain("export {};\n".length);
    expect(sizesRead.filter((n) => n > 10_000)).toEqual([]);
  });
});
