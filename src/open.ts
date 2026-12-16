// `gitviz open [folder]` (spec §2): finds the report or comparison page gitviz wrote and opens it in the default
// browser. It opens only a regular file that git doesn't track, so a page committed to the repository by someone else
// is never opened as if gitviz had written it.
import { execFile } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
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
 * newest page in the folders directly under it (such as `.gitviz/`).
 */
export function findPage(target: string): string {
  if (target.endsWith(".html")) {
    const st = lstatSync(target);
    if (!st.isFile()) throw new Error(`Not a regular file (a symlink is never opened): ${target}`);
    return target;
  }
  if (!existsSync(target)) throw new Error(`No such folder: ${target}. Run gitviz scan first.`);
  const here = pageIn(target);
  if (here) return here.path;
  let best: { path: string; time: number } | null = null;
  for (const e of readdirSync(target, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const p = pageIn(join(target, e.name));
    if (p && (!best || p.time > best.time)) best = p;
  }
  if (!best) throw new Error(`No report.html or compare.html in ${target}. Run gitviz scan first.`);
  return best.path;
}

/** Refuses a page that the repository itself tracks: gitviz never commits its output, so someone else wrote it. */
export function refuseTracked(page: string, repoRoot: string | null): void {
  if (!repoRoot) return;
  const real = realpathSync(page), root = realpathSync(repoRoot);
  if (!real.startsWith(root + sep)) return;
  const rel = relative(root, real).split(sep).join("/");
  if (git(root, ["ls-files", "-z", "--", rel]).length > 0)
    throw new Error(`${rel} is committed to the repository, so gitviz didn't write it here. Not opening it.`);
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
