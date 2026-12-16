// The words the report uses for what the snapshot stores: one owner for each label, shared by both pages.
import type { Context, Fact, Finding, Limitation, Snapshot } from "../core/schema.ts";

type Table = Extract<Fact, { kind: "supabase.table" }>;

/** Spec §3.3: the five RLS display states, derived from the stored fields. `tone` picks the badge, never alone. */
export function rlsLabel(rls: Table["data"]["rls"]): { text: string; tone: "ok" | "info" | "warn" | "fail" | "neutral"; note: string } {
  switch (rls.enabled) {
    case "yes":
      // Spec §3.3 has five display states; on with an unknown policy count is "Unknown", and the note says RLS is on.
      if (rls.policyCount === null) return { text: "Unknown", tone: "neutral", note: "RLS is on, but a migration changes policies in a way UnderGit can't follow, so which policies apply is unknown." };
      return rls.policyCount > 0
        ? { text: "Protected by policies", tone: "ok", note: `RLS is on, with ${rls.policyCount} ${rls.policyCount === 1 ? "policy" : "policies"}. A policy being there doesn't mean it is right.` }
        : { text: "Enabled, no policies (deny all)", tone: "info", note: "RLS is on with no policy, so only server keys can read it. This may be intentional." };
    case "no":
      return { text: "RLS off", tone: "fail", note: "A migration turns row level security off: with Supabase's default grants, the public key reaches every row." };
    case "undeclared":
      return { text: "No RLS in migrations", tone: "warn", note: "The migrations never turn RLS on. It may be set in the Supabase dashboard." };
    case "unknown":
      return { text: "Unknown", tone: "neutral", note: "A migration changes RLS in a way UnderGit can't follow, or couldn't be read." };
  }
}

export const STATUS_WORD: Record<Finding["status"], string> = {
  fail: "Fail", warn: "Warning", unknown: "Unknown", pass: "Pass", "not-applicable": "Not applicable",
};
export const STATUS_TONE: Record<Finding["status"], "fail" | "warn" | "neutral" | "ok"> = {
  fail: "fail", warn: "warn", unknown: "neutral", pass: "ok", "not-applicable": "neutral",
};
const STATUS_ORDER: Record<Finding["status"], number> = { fail: 0, warn: 1, unknown: 2, pass: 3, "not-applicable": 4 };
const CONFIDENCE_ORDER = { high: 0, medium: 1, low: 2 } as const;

/** Most serious first; ties by id, so the order is the same on every run. */
export function byUrgency(a: Finding, b: Finding): number {
  return STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence] ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** What each rule means, in plain words, for the person who no longer reads the code. */
export const RULE_TEXT: Record<string, { name: string; why: string }> = {
  "SB-KEY-BROWSER": {
    name: "Server key in browser code",
    why: "A secret or service_role key bypasses every RLS policy. In browser code it can end up in the bundle anyone downloads.",
  },
  "SB-RLS-BROWSER": {
    name: "Browser reads a table without clear RLS",
    why: "Browser code talks to this table with the public key, so row level security is the only thing between visitors and its rows.",
  },
  CYCLE: {
    name: "Import cycle",
    why: "These files import each other. Cycles make load order fragile and changes ripple further than expected.",
  },
  "LARGE-FILE": {
    name: "Large file",
    why: "A very long source file is harder for people and AI agents to change safely.",
  },
};

/** What to do about a rule's finding, in plain words: the viewer shows it on each finding and in "Copy as a prompt". */
export const RULE_FIX: Record<string, string> = {
  "SB-KEY-BROWSER": "Move the code that uses this key to the server or an edge function, use the publishable (anon) key in the browser, and rotate the exposed key in the Supabase dashboard.",
  "SB-RLS-BROWSER": "Turn row level security on for this table in a migration, with policies that allow only what the browser needs; or move these calls to the server.",
  CYCLE: "Break the loop: move what the files share into a new file that none of them imports back, or make one of the imports lazy.",
  "LARGE-FILE": "Split the file by responsibility into smaller modules, keeping its exports where they are so the files that import it don't change.",
};

export const CONTEXT_WORD: Record<Context, string> = {
  browser: "Browser", server: "Server", edge: "Edge function", shared: "Shared (browser and server)", unknown: "Unknown",
};

export const LIMITATION_TEXT: Record<Limitation["kind"], string> = {
  excluded: "Couldn't be listed or read: a path UnderGit can't record, a submodule or nested repository, something that isn't a file, or past the 100,000-file limit",
  unparsed: "Couldn't be parsed, so their imports and calls are unknown",
  "dynamic-import": "Import a module whose name is computed at run time",
  "unresolved-call": "Call Supabase with a name computed at run time",
  "too-large": "Over the size limit, so not read",
  "symlink-skipped": "Symlinks, never followed",
  "missing-object": "Missing from this partial clone",
  filtered: "Under a git filter (such as Git LFS), so not read",
};

export function describeSource(s: Snapshot["source"]): string {
  const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "unknown");
  const scope = s.scope === "." ? "" : `, folder ${s.scope}`;
  if (s.mode === "commit") return `Commit ${short(s.commitSha)}${scope}`;
  const extra = [s.dirty ? "with uncommitted changes" : "no uncommitted changes", s.includesUntracked ? "untracked files included" : ""].filter(Boolean);
  return `Working tree on ${short(s.baseCommitSha)} (${extra.join(", ")})${scope}`;
}

/** A whole number with thousands separators, the same on every machine. */
export function num(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

export function pct(v: number | null): string {
  return v === null ? "n/a" : `${v}%`;
}
