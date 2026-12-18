// The usage report the app sends `/api/usage` after each scan or comparison (docs/architecture.md §6, §9, AR-9): what
// happened (`scan`, `compare` or `failed`, with an error kind from the fixed list), the file count, the bytes and the
// duration. Closed values and bounded whole numbers only: nothing that names a repository, a branch, a path or a token
// can be put in it. Platform-free, so Node's tests can check it.
import { ERROR_KINDS, type ErrorKind } from "./github/errors.ts";

export const USAGE_KINDS = ["scan", "compare", "failed"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

export type Usage = { kind: UsageKind; errorKind: ErrorKind | null; files: number; bytes: number; ms: number };

/** The largest number any field carries: the server refuses more (§9's strict schema). */
export const USAGE_MAX = 2 ** 31 - 1;

const whole = (n: number) => (Number.isFinite(n) ? Math.min(USAGE_MAX, Math.max(0, Math.round(n))) : 0);

/** The body for `/api/usage`: only the closed fields, each bounded; an unknown error kind becomes "unexpected". */
export function usageBody(u: Usage): string {
  const kind: UsageKind = USAGE_KINDS.includes(u.kind) ? u.kind : "failed";
  const errorKind = kind === "failed" ? ((ERROR_KINDS as readonly string[]).includes(u.errorKind ?? "") ? u.errorKind : "unexpected") : null;
  return JSON.stringify({ kind, errorKind, files: whole(u.files), bytes: whole(u.bytes), ms: whole(u.ms) });
}
