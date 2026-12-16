// `undergit open [folder]` (spec §2): finds the report or comparison page UnderGit wrote and opens it in the default
// browser. It opens only a regular file that git doesn't track, so a page committed to the repository by someone else
// is never opened as if UnderGit had written it.
import { execFile } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { findProgram, git } from "./git.ts";

const PAGES = ["compare.html", "report.html"];

function pageIn(dir: string): { path: string; time: number } | null {
  let best: { path: string; time: number } | null = null;
  for (const name of PAGES) {
    const p = join(dir, name);
    let st;
    try {
      st = lstatSync(p);
    } catch {
      continue;
    }
    if (st.isFile() && (!best || st.mtimeMs > best.time)) best = { path: p, time: st.mtimeMs };
  }
  return best;
}

/**
 * The page to open: `target` itself when it is an .html file; the page in `target` when it holds one; otherwise the
 * newest page in the folders directly under it (such as `.undergit/`).
 */
export function findPage(target: string): string {
  if (target.endsWith(".html")) {
    const st = lstatSync(target);
    if (!st.isFile()) throw new Error(`Not a regular file (a symlink is never opened): ${target}`);
    return target;
  }
  if (!existsSync(target)) throw new Error(`No such folder: ${target}. Run undergit scan first.`);
  const here = pageIn(target);
  if (here) return here.path;
  let best: { path: string; time: number } | null = null;
  for (const e of readdirSync(target, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const p = pageIn(join(target, e.name));
    if (p && (!best || p.time > best.time)) best = p;
  }
  if (!best) throw new Error(`No report.html or compare.html in ${target}. Run undergit scan first.`);
  return best.path;
}

/**
 * Refuses a page UnderGit can't have written: one reached through a symlink, one the repository tracks, or one inside a
 * submodule (or any nested repository recorded as a gitlink). UnderGit never commits its output, so someone else wrote it.
 */
export function refuseForeign(page: string, repoRoot: string | null): void {
  if (!repoRoot) {
    if (lstatSync(page).isSymbolicLink()) throw new Error(`Not opening a symlink: ${page}`);
    return;
  }
  const root = realpathSync(repoRoot);
  const abs = page.startsWith(root + sep) ? page : join(realpathSync(dirname(page)), basename(page));
  if (!abs.startsWith(root + sep)) return;
  const parts = relative(root, abs).split(sep);
  for (let i = 1; i <= parts.length; i++) {
    const rel = parts.slice(0, i).join("/");
    if (lstatSync(join(root, ...parts.slice(0, i))).isSymbolicLink()) throw new Error(`${rel} is a symlink, so UnderGit didn't write ${page}. Not opening it.`);
    const entries = git(root, ["ls-files", "-z", "-s", "--", rel]).toString("utf8").split("\0").filter(Boolean);
    const exact = entries.some((e) => e.slice(e.indexOf("\t") + 1) === rel);
    if (i === parts.length ? entries.length > 0 : exact)
      throw new Error(`${rel} is committed to the repository${i < parts.length ? " (a submodule)" : ""}, so UnderGit didn't write ${page}. Not opening it.`);
  }
}

/** Opens a file with the system's default handler, run by its absolute path with no shell. False if none was found. */
export function openInBrowser(page: string): boolean {
  const [names, args] = process.platform === "darwin" ? [["open"], [page]]
    : process.platform === "win32" ? [["explorer.exe"], [page]]
    : [["xdg-open"], [page]];
  const program = findProgram(names);
  if (!program) return false;
  execFile(program, args, { shell: false, windowsHide: true }, () => {}).unref();
  return true;
}
