// The sample scan's reads are anchored to the folders its walk found (Codex review 6 round 4, BR-34): a folder swapped
// for a symlink after the walk, or a file swapped for another, is refused before a byte of it is read. Each race is made
// deterministic with the scan's seams (after the walk; just before a file is opened). Every read is recorded by the
// file it came from (its device and inode, through the descriptor), so the tests see whether bytes outside the sample
// were read, not only whether the scan threw afterwards.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cpSync, mkdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/repo.ts";

const reads = vi.hoisted(() => [] as string[]);
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const readSync = ((fd: number, ...rest: unknown[]) => {
    const st = fs.fstatSync(fd);
    reads.push(`${st.dev}:${st.ino}`);
    return (fs.readSync as (...a: unknown[]) => number)(fd, ...rest);
  }) as typeof fs.readSync;
  return { ...fs, default: { ...fs, readSync }, readSync };
});

const { SAMPLE_REPO, scanSample } = await import("../src/web/build/landing-sample.ts");

const temps: string[] = [];
afterAll(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));
beforeEach(() => void reads.splice(0));

const MIGRATIONS = join("supabase", "migrations");
const SENTINEL = "create table public.outside_sentinel (id int);\n";

/** A copy of the sample, and beside it a folder of migrations with the same names, each holding the sentinel. */
function setUp() {
  const dir = tempDir("undergit-sample-race-");
  temps.push(dir);
  const repo = join(dir, "repo"), outside = join(dir, "outside");
  cpSync(SAMPLE_REPO, repo, { recursive: true });
  cpSync(join(repo, MIGRATIONS), outside, { recursive: true });
  const files = ["20260301000000_customers.sql", "20260302000000_invoices.sql", "20260303000000_payments.sql", "20260304000000_storage.sql"];
  for (const f of files) writeFileSync(join(outside, f), SENTINEL);
  const ids = files.map((f) => { const st = statSync(join(outside, f)); return `${st.dev}:${st.ino}`; });
  /** Moves the sample's migrations aside and puts a symlink in their place, to `target`. */
  const swap = (target: string) => {
    renameSync(join(repo, MIGRATIONS), join(repo, "supabase", "moved"));
    symlinkSync(target, join(repo, MIGRATIONS));
  };
  return { repo, outside, swap, outsideRead: () => reads.some((r) => ids.includes(r)) };
}

describe("the sample scan never reads through a folder swapped for a symlink (BR-34)", () => {
  it("refuses a folder swapped, after the walk, for a symlink out of the sample, before reading it", () => {
    const { repo, outside, swap, outsideRead } = setUp();
    expect(() => scanSample(repo, { afterWalk: () => swap(outside) })).toThrow(/symlink.*supabase\/migrations/);
    expect(outsideRead(), "bytes outside the sample were read").toBe(false);
  });

  it("refuses a folder swapped for a symlink just before a file in it is opened, before reading it", () => {
    const { repo, outside, swap, outsideRead } = setUp();
    let swapped = false;
    const beforeOpen = (p: string) => { if (!swapped && p.startsWith("supabase/migrations/")) { swapped = true; swap(outside); } };
    expect(() => scanSample(repo, { beforeOpen })).toThrow(/supabase\/migrations\/20260301000000_customers\.sql/);
    expect(swapped).toBe(true);
    expect(outsideRead(), "bytes outside the sample were read").toBe(false);
  });

  it("refuses a folder swapped for a symlink that stays inside the sample", () => {
    const { repo, swap } = setUp();
    expect(() => scanSample(repo, { afterWalk: () => swap(join(repo, "supabase", "moved")) })).toThrow(/symlink.*supabase\/migrations/);
  });

  it("refuses a file swapped for another after the walk", () => {
    const { repo } = setUp();
    const at = join(repo, MIGRATIONS, "20260302000000_invoices.sql");
    const beforeOpen = (p: string) => {
      if (p !== "supabase/migrations/20260302000000_invoices.sql") return;
      mkdirSync(join(repo, "..", "spare"), { recursive: true });
      writeFileSync(join(repo, "..", "spare", "x.sql"), SENTINEL);
      renameSync(join(repo, "..", "spare", "x.sql"), at);
    };
    expect(() => scanSample(repo, { beforeOpen })).toThrow(/changed.*20260302000000_invoices\.sql/);
  });

  it("still reads the sample, every read from a file the walk found", () => {
    const { repo, outsideRead } = setUp();
    expect(scanSample(repo).inventory.length).toBeGreaterThan(20);
    expect(outsideRead()).toBe(false);
  });
});
