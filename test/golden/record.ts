// Records the golden baseline (docs/architecture.md §4 "Two baselines", AR-3): every case of cases.ts run through the
// real command line (`node src/cli.ts`, in a child process), with the scan time fixed by fixed-clock.ts. Each case
// gets a folder under test/golden/recorded/ holding exactly what the CLI wrote, plus stdout.txt: the commands and
// what they printed, with the temporary folders shown as <work> and <out>.
//
//   npm run golden:update            re-records every case (only when a change in the outputs is intended)
//   node test/golden/record.ts <name> re-records the named cases
//
// test/golden.test.ts records again into a temporary folder and compares byte for byte. No network: the only git
// transport used is a local clone.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CASES, gitEnv, makeGoldenRepo, runGit, type Ctx, type GoldenCase } from "./cases.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
export const RECORDED = join(HERE, "recorded");
const CLI = join(HERE, "..", "..", "src", "cli.ts");
const CLOCK = pathToFileURL(join(HERE, "fixed-clock.ts")).href;

/** The CLI's environment: the caller's (so TZ, LANG… still vary), minus git's and Node's settings, with an empty home. */
function cliEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.toUpperCase().startsWith("GIT_") && k !== "NODE_OPTIONS") env[k] = v;
  return { ...env, HOME: home, XDG_CONFIG_HOME: home };
}

function run(args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ["--import", CLOCK, CLI, ...args], { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`undergit ${args.join(" ")} failed (${err.code}):\n${stderr}`));
      else resolve(stdout);
    });
  });
}

const quote = (a: string) => (/^[\w./:@<>=-]+$/.test(a) ? a : JSON.stringify(a));

async function recordCase(c: GoldenCase, dest: string): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "undergit-golden-")));
  const work = join(root, "work");
  const home = join(root, "home");
  mkdirSync(work);
  mkdirSync(home);
  const out = join(dest, c.name);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const env = gitEnv(home);
  const transcript: string[] = [];
  // Longest first, so a folder inside another is replaced before its parent.
  const places = [[out, "<out>"], [work, "<work>"]].sort((a, b) => b[0]!.length - a[0]!.length) as [string, string][];
  const neutral = (s: string) => places.reduce((t, [p, name]) => t.split(p).join(name), s);
  const ctx: Ctx = {
    work,
    repo: (name, files) => makeGoldenRepo(join(work, name), env, files),
    git: (cwd, ...args) => runGit(cwd, env, args),
    out: (sub) => join(out, sub),
    cli: async (sub, args, cwd) => {
      const full = [...args, "--out", join(out, sub)];
      const stdout = await run(full, cwd, cliEnv(home));
      transcript.push(`$ undergit ${full.map(quote).join(" ")}`, stdout.trimEnd(), "");
    },
  };
  try {
    await c.run(ctx);
    writeFileSync(join(out, "stdout.txt"), neutral(transcript.join("\n")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}


/** Records the named cases (all by default) into `dest`, a few at a time. */
export async function recordAll(dest: string, names?: string[]): Promise<string[]> {
  const chosen = names?.length ? CASES.filter((c) => names.includes(c.name)) : CASES;
  if (names?.length && chosen.length !== names.length) throw new Error(`Unknown case: ${names.filter((n) => !CASES.some((c) => c.name === n)).join(", ")}`);
  const queue = [...chosen];
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) await recordCase(c, dest);
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return chosen.map((c) => c.name);
}

if (import.meta.main) {
  const names = process.argv.slice(2);
  if (!names.length) rmSync(RECORDED, { recursive: true, force: true });
  const done = await recordAll(RECORDED, names);
  console.log(`Recorded ${done.length} golden case(s) in ${RECORDED}`);
}
