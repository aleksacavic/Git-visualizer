// What the Functions and the hourly Worker are given (docs/architecture.md §9): the D1 binding, the secrets and the
// one setting. The D1 types are the small part of Cloudflare's D1 API that UnderGit uses, so no Cloudflare type
// package is needed; the tests give a SQLite database behind the same shape (test/helpers/fake-d1.ts).

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  meta?: { changes?: number };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  /** Runs the statements in order as one transaction: all of them, or none. */
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

/** The secrets and settings, none in the repository (§9 "Secrets"). A missing one makes what needs it fail closed. */
export type Env = {
  DB: D1Database;
  OWNER_EMAIL?: string;
  /** The Access team's name: the issuer is https://<ACCESS_TEAM>.cloudflareaccess.com. */
  ACCESS_TEAM?: string;
  /** The UnderGit Access application's audience tag. */
  ACCESS_AUD?: string;
  /** The hostnames the site answers on, comma-separated (undergit.pages.dev, later undergit.dev). */
  ALLOWED_HOSTS?: string;
  /** The key for hashing IP addresses of access requests. */
  IP_SALT?: string;
  /** UnderGit's seat allocation (step F). */
  UNDERGIT_SEATS?: string;
  /** Step F: the Cloudflare API token for the sign-in list, seats and the portal's numbers. */
  CF_API_TOKEN?: string;
};

/** Emails in one canonical form everywhere (§9): trimmed and lower-cased. */
export const canonicalEmail = (email: string): string => email.trim().toLowerCase();

/** The allowed hosts, lower-cased; none when the secret is missing (then every host is refused). */
export function allowedHosts(env: Env): string[] {
  return (env.ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
}
