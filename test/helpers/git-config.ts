// Git's configuration in a test's hands, for the generator of the landing sample too (test/landing-sample-git.test.ts;
// Codex review 6 round 12, BR-80). The generator (src/web/build/sample-bundle.ts) passes no GIT_* variable on, so a
// test can't give it GIT_CONFIG_NOSYSTEM through its environment, and it would read the machine's system file. A test
// file loads this module in `vi.hoisted` and mocks `node:child_process` with `cpMock`: while `configured` runs, every
// `execFileSync` (the generator's, the HEAD check's and the test's own) runs with no system file and the user's
// settings `home`'s alone (HOME, XDG_CONFIG_HOME and GIT_CONFIG_GLOBAL). Outside it, nothing is changed. Nothing here
// imports node:child_process itself: the real one is reached through the mock's original.
import { join } from "node:path";

const control = { env: null as Record<string, string> | null };

type Original = <T>() => Promise<T>;
type Options = { env?: NodeJS.ProcessEnv } & Record<string, unknown>;

/** `node:child_process`, its `execFileSync` given the test's Git configuration while `configured` runs. */
export async function cpMock(original: Original) {
  const cp = await original<typeof import("node:child_process")>();
  const execFileSync = (file: string, args: readonly string[], options?: Options) =>
    control.env === null
      ? cp.execFileSync(file, args, options as never)
      : cp.execFileSync(file, args, { ...options, env: { ...(options?.env ?? process.env), ...control.env } } as never);
  return { ...cp, execFileSync, default: { ...cp, execFileSync } };
}

/**
 * Runs `f` with Git's configuration the test's (BR-80): no system file (GIT_CONFIG_NOSYSTEM), and the user's settings
 * `home/.gitconfig` alone, with HOME and XDG_CONFIG_HOME in `home` too.
 */
export function configured<T>(home: string, f: () => T): T {
  const global = join(home, ".gitconfig");
  const set = { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), GIT_CONFIG_GLOBAL: global };
  const before = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
  Object.assign(process.env, set);
  control.env = { ...set, GIT_CONFIG_NOSYSTEM: "1" };
  try {
    return f();
  } finally {
    control.env = null;
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
