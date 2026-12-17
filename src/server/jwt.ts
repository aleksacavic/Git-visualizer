// The Access JWT, checked in full (docs/architecture.md §9): from the `Cf-Access-Jwt-Assertion` header; RS256 only;
// signed by a key of the team's published JWKS (https://<team>.cloudflareaccess.com/cdn-cgi/access/certs), kept at
// most ten minutes and fetched again once on an unknown key; the issuer exactly https://<team>.cloudflareaccess.com; the audience including
// ACCESS_AUD; not expired, and `nbf` / `iat` checked when present; an `email` claim (service tokens and other
// identities without one are refused). WebCrypto only, the same in Workers and Node.

export type Verified = { email: string };
export type JwtFailure = "missing" | "malformed" | "algorithm" | "unknown-key" | "signature" | "issuer" | "audience" | "expired" | "not-yet" | "no-email" | "config" | "keys";

type Jwk = { kid?: unknown; kty?: unknown; n?: unknown; e?: unknown; alg?: unknown };

/** How far a clock may be off for `nbf` and `iat` (seconds). `exp` gets no leeway. */
const SKEW = 60;
/** An unknown key fetches the keys again at most this often per isolate (ms), so a forged `kid` can't flood the JWKS. */
const REFRESH_FLOOR_MS = 10_000;
/**
 * How long fetched keys are trusted (ms) before they are fetched again (Codex CR-6): a key the team stops publishing
 * is refused within this time in every isolate. Past it, the keys must be fetched again before any is accepted.
 */
export const KEYS_MAX_AGE_MS = 10 * 60_000;

const decoder = new TextDecoder();

function base64url(s: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function json(bytes: Uint8Array | null): Record<string, unknown> | null {
  if (!bytes) return null;
  try {
    const v: unknown = JSON.parse(decoder.decode(bytes));
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The team's signing keys, kept per isolate for at most KEYS_MAX_AGE_MS, and fetched again once when a token names a
 * key that isn't there. Expired keys are never used: if they can't be fetched again, the token is refused (fail closed).
 * Fetches, failed or not, are at most one per REFRESH_FLOOR_MS, so neither a forged `kid` nor an outage floods the JWKS.
 */
export class AccessKeys {
  private keys = new Map<string, CryptoKey>();
  /** When the keys held were fetched (a successful fetch). */
  private loadedAt = -Infinity;
  /** When the keys were last asked for, whatever the answer. */
  private fetchedAt = -Infinity;
  private readonly url: string;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;

  constructor(team: string, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
    this.url = `https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`;
    this.fetcher = fetcher;
    this.now = now;
  }

  /** The key named `kid`, or null if the team doesn't publish it (after one refresh). Throws if the keys can't be read. */
  async key(kid: string): Promise<CryptoKey | null> {
    const now = this.now();
    const fresh = now - this.loadedAt < KEYS_MAX_AGE_MS;
    if (fresh) {
      const known = this.keys.get(kid);
      if (known) return known;
    }
    if (now - this.fetchedAt < REFRESH_FLOOR_MS) {
      if (!fresh) throw new Error("keys"); // expired, and the last fetch was just now and failed: refused
      return null;
    }
    await this.refresh();
    return this.keys.get(kid) ?? null;
  }

  private async refresh(): Promise<void> {
    this.fetchedAt = this.now();
    this.keys = new Map(); // nothing expired survives a failed fetch
    const res = await this.fetcher(this.url, { redirect: "error", headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("keys");
    const body = (await res.json()) as { keys?: Jwk[] };
    const next = new Map<string, CryptoKey>();
    for (const k of Array.isArray(body.keys) ? body.keys : []) {
      if (typeof k.kid !== "string" || k.kty !== "RSA" || typeof k.n !== "string" || typeof k.e !== "string") continue;
      if (k.alg !== undefined && k.alg !== "RS256") continue;
      const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: k.n, e: k.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      next.set(k.kid, key);
    }
    this.keys = next;
    this.loadedAt = this.fetchedAt;
  }
}

export type JwtConfig = { team: string; aud: string; keys: AccessKeys; now?: () => number };

/** Checks an Access assertion in full. Returns the email (as the token has it) or why it was refused. */
export async function verifyAccessJwt(token: string | null, c: JwtConfig): Promise<Verified | { failure: JwtFailure }> {
  if (!c.team || !c.aud) return { failure: "config" };
  if (!token) return { failure: "missing" };
  const parts = token.split(".");
  if (parts.length !== 3) return { failure: "malformed" };
  const header = json(base64url(parts[0]!));
  const claims = json(base64url(parts[1]!));
  const signature = base64url(parts[2]!);
  if (!header || !claims || !signature) return { failure: "malformed" };
  if (header.alg !== "RS256") return { failure: "algorithm" };
  if (typeof header.kid !== "string") return { failure: "unknown-key" };
  let key: CryptoKey | null;
  try {
    key = await c.keys.key(header.kid);
  } catch {
    return { failure: "keys" };
  }
  if (!key) return { failure: "unknown-key" };
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signed))) return { failure: "signature" };
  if (claims.iss !== `https://${c.team}.cloudflareaccess.com`) return { failure: "issuer" };
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(c.aud)) return { failure: "audience" };
  const now = Math.floor((c.now ?? Date.now)() / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= now) return { failure: "expired" };
  if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > now + SKEW)) return { failure: "not-yet" };
  if (claims.iat !== undefined && (typeof claims.iat !== "number" || claims.iat > now + SKEW)) return { failure: "not-yet" };
  const email = claims.email;
  if (typeof email !== "string" || !email.trim() || !email.includes("@") || email.length > 320) return { failure: "no-email" };
  return { email };
}
