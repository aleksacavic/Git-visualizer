// Chromium for the browser suites, from Playwright (audit P6-4). Playwright is not a dependency of UnderGit: it is
// found where it is installed (here, the environment's own copy; elsewhere `npx playwright install chromium` with
// Playwright installed globally). Without it the browser suites FAIL, with the reason, so a run can't pass while the
// isolation, token, CSP and hostile-snapshot checks didn't run. `UNDERGIT_SKIP_BROWSER=1` skips them on purpose, and
// each skipped suite prints one warning line naming itself. One helper for all the browser suites.
import { createRequire } from "node:module";

// Code passed to evaluate runs in the browser; the project is typed for Node, without the DOM library.
export type Browser = { newContext(o?: object): Promise<any>; close(): Promise<void> };
export type Chromium = { launch(): Promise<Browser> };

export const SKIP_VARIABLE = "UNDERGIT_SKIP_BROWSER";

type Deps = { require: (id: string) => unknown; env: Record<string, string | undefined>; warn: (line: string) => void };

/** Chromium, or a stand-in whose launch fails with the reason; `skip` only when the variable asks for it. */
export function loadChromium(suite: string, deps: Deps): { skip: boolean; chromium: Chromium } {
  const failing = (why: string): Chromium => ({
    launch: async () => {
      throw new Error(`Chromium couldn't be loaded (${why}). The browser tests need Playwright and its Chromium (see README, "Tests"); set ${SKIP_VARIABLE}=1 to skip them, with a warning.`);
    },
  });
  if (deps.env[SKIP_VARIABLE] === "1") {
    deps.warn(`WARNING: ${SKIP_VARIABLE}=1: SKIPPED the browser tests of ${suite}. They did not run, so they prove nothing.`);
    return { skip: true, chromium: failing(`skipped by ${SKIP_VARIABLE}=1`) };
  }
  try {
    const c = (deps.require("playwright") as { chromium?: Chromium }).chromium;
    return c ? { skip: false, chromium: c } : { skip: false, chromium: failing("Playwright has no chromium") };
  } catch (e) {
    return { skip: false, chromium: failing(e instanceof Error ? e.message.split("\n")[0]! : String(e)) };
  }
}

const here = { require: createRequire(import.meta.url), env: process.env };

/** What the suites launch. */
export const chromium: Chromium = loadChromium("", { ...here, warn: () => {} }).chromium;

/** For `describe.skipIf(skipBrowser("…"))`: true only under UNDERGIT_SKIP_BROWSER=1, after one loud line. */
export function skipBrowser(suite: string): boolean {
  return loadChromium(suite, { ...here, warn: (line) => process.stderr.write(`\n${line}\n`) }).skip;
}
