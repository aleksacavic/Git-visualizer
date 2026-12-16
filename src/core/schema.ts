// The snapshot's shape (spec §3), as Zod schemas: the one definition the scanner writes and `compare` reads back.
// Objects are strict, so a snapshot carrying fields this version does not know is refused rather than half-read.
import { z } from "zod";
import { SCHEMA_VERSION } from "../version.ts";

/**
 * A repository-relative path as git writes it: forward slashes, no `.`/`..`/empty segments, not absolute, no
 * backslash or NUL. Anything else in a snapshot means the file was not written by UnderGit.
 */
export function isRepoPath(p: string): boolean {
  return p.length > 0 && p.length <= 4096 && !/[\\\0]/.test(p) && !p.startsWith("/") && !/^[A-Za-z]:\//.test(p) &&
    p.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}
const RelPath = z.string().min(1).max(4096).refine(isRepoPath, { message: "not a repository-relative path" });
const Text = z.string().max(4096);
const Hash = z.string().regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/, "not a git object id");

export const Evidence = z.strictObject({
  file: RelPath,
  line: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
});

export const Ref = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("fact"), id: z.string().min(1) }),
  z.strictObject({ type: z.literal("file"), path: RelPath }),
]);

export const Category = z.enum(["source", "test", "generated", "config", "asset", "vendored", "tooling", "other"]);
export const Language = z.enum(["ts", "tsx", "js", "jsx", "dts", "sql", "json", "css", "html", "md", "other"]);
export const Context = z.enum(["browser", "server", "edge", "shared", "unknown"]);
// ok: read and counted. binary: read, not text. too-large: over the size cap, not read for analysis.
// unparsed: text, but the parser could not make sense of it (set from phase 2).
export const FileStatus = z.enum(["ok", "binary", "too-large", "unparsed"]);

export const FileEntry = z
  .strictObject({
    path: RelPath,
    category: Category,
    language: Language,
    context: Context.nullable(),
    status: FileStatus,
    lines: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
    contentHash: Hash.nullable(), // git blob id (sha1 of "blob <size>\0<content>"); null when not hashed
  })
  .refine((f) => f.lines === 0 || f.status === "ok" || f.status === "unparsed", { message: "a file that wasn't read has no lines" });

const fact = <K extends string, D extends z.ZodType>(kind: K, data: D) =>
  z.strictObject({ id: z.string().min(1), kind: z.literal(kind), data, evidence: z.array(Evidence) });

const PathData = z.strictObject({ path: RelPath });
const KeyKind = z.enum(["publishable", "anon", "secret", "service_role", "unknown"]);
const TableOp = z.enum(["select", "insert", "update", "upsert", "delete", "unknown"]);
const BucketOp = z.enum(["upload", "download", "list", "remove", "move", "copy", "url", "unknown"]);

export const Fact = z.discriminatedUnion("kind", [
  fact("framework", z.strictObject({ workspace: z.string(), name: z.string(), version: z.string() })),
  fact("dependency", z.strictObject({ workspace: z.string(), name: z.string(), version: z.string(), dev: z.boolean() })),
  fact("test-file", z.strictObject({ path: RelPath, type: z.enum(["unit", "e2e", "unknown"]), runner: z.string().nullable() })),
  fact("deploy.docker", PathData),
  fact("deploy.compose", PathData),
  fact("deploy.ci", z.strictObject({ path: RelPath, provider: z.string() })),
  fact("env.example", PathData),
  fact("supabase.client", z.strictObject({
    file: RelPath,
    keyKind: KeyKind,
    keyEvidence: z.enum(["literal-prefix", "env-name", "unknown"]),
  })),
  fact("supabase.table", z.strictObject({
    schema: z.string(),
    name: z.string(),
    rls: z.strictObject({
      enabled: z.enum(["yes", "no", "undeclared", "unknown"]),
      policyCount: z.number().int().nonnegative().nullable(),
      source: z.literal("migrations"),
    }),
  })),
  fact("supabase.bucket", z.strictObject({ name: z.string() })),
  fact("supabase.edge-function", z.strictObject({ name: z.string(), path: RelPath })),
  fact("supabase.rpc", z.strictObject({ name: z.string(), declaredIn: RelPath.nullable() })),
  fact("supabase.table-access", z.strictObject({ table: z.string(), operation: TableOp, context: Context })),
  fact("supabase.bucket-access", z.strictObject({ bucket: z.string(), operation: BucketOp, context: Context })),
]);

export const Relationship = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["imports", "invokes-function", "accesses-table", "accesses-bucket", "calls-rpc"]),
  from: Ref,
  to: Ref.nullable(),
  certainty: z.enum(["resolved", "inferred", "unresolved"]),
  evidence: z.array(Evidence),
});

export const Finding = z.strictObject({
  id: z.string().min(1),
  ruleId: z.string().min(1),
  status: z.enum(["fail", "warn", "pass", "unknown", "not-applicable"]),
  confidence: z.enum(["high", "medium", "low"]),
  title: Text,
  refs: z.array(Ref),
  relationshipIds: z.array(z.string()),
  evidence: z.array(Evidence),
  unknowns: z.array(z.string()),
});

export const Limitation = z.strictObject({
  kind: z.enum(["excluded", "unparsed", "dynamic-import", "unresolved-call", "too-large", "symlink-skipped", "missing-object", "filtered"]),
  count: z.number().int().positive(),
  examples: z.array(Text).max(10),
});

export const Source = z.strictObject({
  repoId: Hash.nullable(), // null: a shallow clone, whose first commit can't be seen
  repoName: z.string().max(255),
  mode: z.enum(["commit", "working-tree"]),
  commitSha: Hash.nullable(),
  baseCommitSha: Hash.nullable(),
  dirty: z.boolean(),
  includesUntracked: z.boolean(),
  scope: z.string(),
  configHash: z.string(),
  scannedAt: z.iso.datetime(),
});

const unique = (items: { id?: string; path?: string }[], key: "id" | "path") => new Set(items.map((i) => i[key])).size === items.length;

export const Snapshot = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  analyser: z.strictObject({ version: z.string(), rulesetVersion: z.string() }),
  source: Source,
  inventory: z.array(FileEntry),
  facts: z.array(Fact),
  relationships: z.array(Relationship),
  findings: z.array(Finding),
  limitations: z.array(Limitation),
}).superRefine((s, ctx) => {
  if (!unique(s.inventory, "path")) ctx.addIssue({ code: "custom", message: "duplicate path in the inventory" });
  for (const k of ["facts", "relationships", "findings"] as const)
    if (!unique(s[k], "id")) ctx.addIssue({ code: "custom", message: `duplicate id in ${k}` });
});

export type Evidence = z.infer<typeof Evidence>;
export type Ref = z.infer<typeof Ref>;
export type Category = z.infer<typeof Category>;
export type Language = z.infer<typeof Language>;
export type Context = z.infer<typeof Context>;
export type FileStatus = z.infer<typeof FileStatus>;
export type FileEntry = z.infer<typeof FileEntry>;
export type Fact = z.infer<typeof Fact>;
export type Relationship = z.infer<typeof Relationship>;
export type Finding = z.infer<typeof Finding>;
export type Limitation = z.infer<typeof Limitation>;
export type Source = z.infer<typeof Source>;
export type Snapshot = z.infer<typeof Snapshot>;
