// A stand-in for Cloudflare D1 in the server's tests (docs/architecture.md §10 "Functions"): an in-memory SQLite
// database (Node's own node:sqlite) behind the part of D1's API UnderGit uses, with the real migrations applied.
// `failing` makes every statement throw, as a D1 outage would; `log` keeps every statement run; `beforeBatch` runs
// just before a batch, so a test can change the database between a handler's reads and its conditional write.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { D1Database, D1PreparedStatement, D1Result } from "../../src/server/env.ts";

const MIGRATIONS = join(import.meta.dirname, "..", "..", "migrations");

type Value = string | number | null | bigint | Uint8Array;

export class FakeD1 implements D1Database {
  readonly db = new DatabaseSync(":memory:");
  failing = false;
  readonly log: string[] = [];
  beforeBatch: ((statements: string[]) => void) | null = null;

  constructor() {
    for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) this.db.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  }

  prepare(sql: string): D1PreparedStatement {
    return new Statement(this, sql, []);
  }

  async batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    if (this.failing) throw new Error("D1_ERROR: unavailable");
    this.beforeBatch?.(statements.map((s) => (s as Statement).text));
    if (this.failing) throw new Error("D1_ERROR: unavailable");
    this.db.exec("BEGIN");
    try {
      const out: D1Result[] = [];
      for (const s of statements) out.push((s as Statement).runNow());
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** A direct query, for the tests' own checks. */
  rows<T = Record<string, unknown>>(sql: string, ...values: Value[]): T[] {
    return this.db.prepare(sql).all(...values) as T[];
  }
}

class Statement implements D1PreparedStatement {
  private readonly d: FakeD1;
  readonly sql: string;
  private readonly values: Value[];

  constructor(d: FakeD1, sql: string, values: Value[]) {
    this.d = d;
    this.sql = sql;
    this.values = values;
  }

  get text(): string {
    return this.sql;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new Statement(this.d, this.sql, values as Value[]);
  }

  private check(): void {
    if (this.d.failing) throw new Error("D1_ERROR: unavailable");
    this.d.log.push(this.sql);
  }

  async first<T>(): Promise<T | null> {
    this.check();
    return ((this.d.db.prepare(this.sql).get(...this.values) as T | undefined) ?? null);
  }

  async all<T>(): Promise<D1Result<T>> {
    this.check();
    return { results: this.d.db.prepare(this.sql).all(...this.values) as T[] };
  }

  async run(): Promise<D1Result> {
    return this.runNow();
  }

  runNow(): D1Result {
    this.check();
    // A batch returns the rows of a statement that reads, as D1 does.
    if (/^\s*(SELECT|WITH)\b|\bRETURNING\b/i.test(this.sql)) return { results: this.d.db.prepare(this.sql).all(...this.values) as Record<string, unknown>[], meta: { changes: 0 } };
    const r = this.d.db.prepare(this.sql).run(...this.values);
    return { results: [], meta: { changes: Number(r.changes) } };
  }
}
