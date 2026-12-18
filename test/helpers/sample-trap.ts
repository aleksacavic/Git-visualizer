// The filesystem trap of the landing sample's tests (test/landing-sample-source.test.ts, test/landing-sample-git.test.ts;
// Codex review 6 rounds 5 to 9): every node:fs call on a path in a folder `site/sample-repo`, while `trap.on`, is
// recorded and refused; while `trap.hook` is set, it is handed to the hook first (a test that changes the folder as the
// generator walks it). A test file loads this module in `vi.hoisted` and mocks `node:fs` and `node:fs/promises` with
// `fsMock` and `fspMock`, so UnderGit's own modules get the trapped functions (`fs.promises` too, round 7, BR-62).
// Nothing here imports node:fs itself: the real one is reached through the mocks' originals.
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";

export const trap = { on: false, touched: [] as string[], hook: null as ((name: string, path: string) => void) | null };

/**
 * The path `a` names, if it names one, as given (round 9, BR-72: `.` and `..` are left for the system to resolve, so a
 * symlink followed by `..` is resolved as `fs` would): a string or a Buffer as it stands, a file URL decoded (`%2D` is
 * a hyphen, round 8, BR-67); a relative path is joined to the working folder without being normalised.
 */
function pathOf(a: unknown): string | null {
  let p: string;
  if (typeof a === "string") p = a;
  else if (a instanceof Uint8Array) p = Buffer.from(a).toString("utf8");
  else if (!(a instanceof URL)) return null;
  else {
    try {
      p = fileURLToPath(a);
    } catch {
      try {
        p = decodeURIComponent(a.pathname); // fs refuses it too; matched all the same
      } catch {
        p = a.pathname;
      }
    }
  }
  return isAbsolute(p) ? p : `${process.cwd()}/${p}`;
}

/** Whether `path` lies in a folder `site/sample-repo` by its components: either separator, `.` and `..` applied, any case. */
function under(path: string): boolean {
  const parts: string[] = [];
  for (const c of path.split(/[\\/]+/)) {
    if (c === "" || c === ".") continue;
    if (c === "..") parts.pop();
    else parts.push(c.toLowerCase());
  }
  return parts.some((c, i) => c === "site" && parts[i + 1] === "sample-repo");
}

/**
 * `fs`'s functions, trapped. `real` (the unmocked native realpath) also catches a path that reaches the folder through
 * a symlink: it is given the path as written, so the system resolves each symlink before any `..` after it (BR-72),
 * and only then are the components matched.
 */
function fsTrap(fs: Record<string, unknown>, real: (p: string) => string): Record<string, unknown> {
  const inFolder = (a: unknown) => {
    const p = pathOf(a);
    if (p === null) return false;
    if (under(p)) return true;
    try {
      return under(real(p));
    } catch {
      return false; // not there
    }
  };
  const wrapped: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(fs)) {
    if (typeof f !== "function" || /^[A-Z]/.test(name)) continue;
    wrapped[name] = (...args: unknown[]) => {
      const hit = args.find(inFolder);
      if (hit !== undefined) {
        const path = hit instanceof URL ? hit.href : String(hit);
        if (trap.on) {
          trap.touched.push(`${name}(${path})`);
          throw new Error(`the build touched the sample's folder: ${name}`);
        }
        trap.hook?.(name, path);
      }
      return (f as (...a: unknown[]) => unknown)(...args);
    };
  }
  return wrapped;
}

type Original = <T>() => Promise<T>;

/** `node:fs`, trapped (its `promises` object too: a copy of the original would let its reads through). */
export async function fsMock(original: Original) {
  const fs = await original<typeof import("node:fs")>();
  const real = (p: string) => fs.realpathSync.native(p);
  const wrapped = { ...fsTrap(fs as unknown as Record<string, unknown>, real), promises: { ...fs.promises, ...fsTrap(fs.promises as unknown as Record<string, unknown>, real) } };
  return { ...fs, ...wrapped, default: { ...fs, ...wrapped } };
}

/** `node:fs/promises`, trapped. */
export async function fspMock(original: Original) {
  const fs = await original<typeof import("node:fs/promises")>();
  const { realpathSync } = await vi.importActual<typeof import("node:fs")>("node:fs");
  const wrapped = fsTrap(fs as unknown as Record<string, unknown>, (p) => realpathSync.native(p));
  return { ...fs, ...wrapped, default: { ...fs, ...wrapped } };
}

/** Runs `f` with every filesystem call on a sample folder refused; returns what it gave and the calls it made there. */
export function trapped<T>(f: () => T): { value: T; touched: string[] } {
  trap.touched = [];
  trap.on = true;
  try {
    return { value: f(), touched: trap.touched };
  } finally {
    trap.on = false;
  }
}
