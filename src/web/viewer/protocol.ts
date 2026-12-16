// The messages between the app and the viewer (docs/architecture.md §7): both sides accept only these shapes. The
// viewer starts with a hello to its parent window, carrying the frame's challenge and one end of a MessageChannel;
// everything after that goes over the channel. Platform-free: the app, the viewer and the tests use it.
import "../jitless.ts"; // first, before any schema is made
import { z } from "zod";
import { Snapshot } from "../../core/schema.ts";

/** The report's tabs, then the comparison's. The viewer's address fragment only ever holds one of these words. */
export const REPORT_TABS = ["overview", "map", "supabase", "code", "files"] as const;
export const COMPARE_TABS = ["overview", "changes", "files"] as const;
export const Tab = z.enum(["overview", "map", "supabase", "code", "files", "changes"]);
export type Tab = z.infer<typeof Tab>;

/** The theme the visitor chose: the app hands it to the viewer, and the viewer's own switch hands it back. */
export const Theme = z.enum(["system", "light", "dark"]);
export type Theme = z.infer<typeof Theme>;

/** The challenge the app puts in the frame's fragment (`#c=…`): 32 random bytes, base64url. */
export const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
/** "Copy as a prompt": at most 20 KB of text, counted in UTF-8 bytes. */
export const COPY_MAX_BYTES = 20_000;

export const Hello = z.strictObject({ kind: z.literal("hello"), challenge: z.string().regex(CHALLENGE) });

/** App → viewer, over the channel. The snapshots are checked separately (`checkSnapshot`), with limits first. */
export const ToViewer = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("report"), snapshot: z.unknown(), previous: z.unknown().nullable(), tab: Tab.nullable() }),
  z.strictObject({ kind: z.literal("compare"), a: z.unknown(), b: z.unknown(), tab: Tab.nullable() }),
  z.strictObject({ kind: z.literal("tab"), tab: Tab }),
  z.strictObject({ kind: z.literal("copied"), ok: z.boolean() }),
  z.strictObject({ kind: z.literal("theme"), theme: Theme }),
]);
export type ToViewer = z.infer<typeof ToViewer>;
/** What the app shows in a frame: a report (with the previous scan of the same repository, if any) or a comparison. */
export type ShowData = Extract<ToViewer, { kind: "report" | "compare" }>;

const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

/** Viewer → app, over the channel. */
export const FromViewer = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("copy"), text: z.string().min(1).max(COPY_MAX_BYTES).refine((t) => utf8Bytes(t) <= COPY_MAX_BYTES) }),
  z.strictObject({ kind: z.literal("tab"), tab: Tab }),
  z.strictObject({ kind: z.literal("shown") }),
  z.strictObject({ kind: z.literal("refused"), reason: z.enum(["invalid", "too-large"]) }),
  z.strictObject({ kind: z.literal("theme"), theme: Theme }),
]);
export type FromViewer = z.infer<typeof FromViewer>;

/**
 * Limits checked before the schema, so a snapshot that is valid but huge can't freeze the viewer (§6, AR-11): the
 * number of values, each array's length and each string's length.
 */
export type Limits = { values: number; array: number; string: number; depth: number };
export const SNAPSHOT_LIMITS: Readonly<Limits> = { values: 5_000_000, array: 500_000, string: 8_192, depth: 12 };

export type Checked = { ok: true; snapshot: Snapshot } | { ok: false; reason: "invalid" | "too-large" };

/** Walks a value without recursion, counting; false as soon as a limit is passed. */
export function withinLimits(value: unknown, l: Readonly<Limits> = SNAPSHOT_LIMITS): boolean {
  const stack: [unknown, number][] = [[value, 0]];
  let seen = 0;
  while (stack.length) {
    const [v, depth] = stack.pop()!;
    if (++seen > l.values || depth > l.depth) return false;
    if (typeof v === "string") {
      if (v.length > l.string) return false;
    } else if (Array.isArray(v)) {
      if (v.length > l.array) return false;
      for (const x of v) stack.push([x, depth + 1]);
    } else if (v !== null && typeof v === "object") {
      const keys = Object.keys(v);
      if (keys.length > 64) return false;
      for (const k of keys) stack.push([(v as Record<string, unknown>)[k], depth + 1]);
    }
  }
  return true;
}

/** A snapshot from the app, or loaded from a file: within the limits, then valid against the full schema. */
export function checkSnapshot(value: unknown): Checked {
  if (!withinLimits(value)) return { ok: false, reason: "too-large" };
  const parsed = Snapshot.safeParse(value);
  return parsed.success ? { ok: true, snapshot: parsed.data } : { ok: false, reason: "invalid" };
}

/** The tab named by a fragment (`#map`), if it is one of `tabs`. Anything else in a fragment is ignored. */
export function tabOf(fragment: string, tabs: readonly string[]): Tab | null {
  const word = fragment.replace(/^#/, "");
  return tabs.includes(word) ? (word as Tab) : null;
}
