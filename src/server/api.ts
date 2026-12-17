// UnderGit's own endpoints for approved people (docs/architecture.md §9): `GET /api/me` and `POST /api/usage`, and the
// public `POST /request-access`. The email always comes from the verified Access token (or, for a request, the form),
// the time from the server. Refused bodies, raw values and GitHub's texts are never logged.
import { ERROR_KINDS } from "../web/app/github/errors.ts";
import { USAGE_KINDS, USAGE_MAX } from "../web/app/usage.ts";
import { readCapped } from "./body.ts";
import { canonicalEmail, type Env } from "./env.ts";
import { REQUEST_INVALID_PAGE, REQUEST_LIMIT_PAGE, REQUEST_RECORDED_PAGE, UNAVAILABLE_PAGE } from "./pages.ts";
import { addRequest, count, logUsage, type UsageRow } from "./store.ts";

/** §9's limits. */
export const LIMITS = {
  usageBody: 1024,
  usagePerDay: 500,
  // 500 characters of a 4-byte script, percent-encoded, with the email: well under this.
  requestBody: 8192,
  requestNote: 500,
  requestsPerIp: 5,
  requestsPerDay: 30,
} as const;

export const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

export const htmlPage = (status: number, body: string): Response =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });

/** Whether a request comes from the site's own page: the `Origin` header is this request's own origin. */
export const sameOrigin = (request: Request): boolean => request.headers.get("origin") === new URL(request.url).origin;

export function me(email: string, owner: boolean): Response {
  return json(200, { email, owner });
}

/** The strict schema of the usage body (AR-9): exactly the five fields, closed lists, bounded whole numbers. */
export function parseUsage(text: string): UsageRow | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort();
  if (keys.join(",") !== "bytes,errorKind,files,kind,ms") return null;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= USAGE_MAX;
  if (!(USAGE_KINDS as readonly unknown[]).includes(o.kind)) return null;
  if (o.kind === "failed" ? !(ERROR_KINDS as readonly unknown[]).includes(o.errorKind) : o.errorKind !== null) return null;
  if (!whole(o.files) || !whole(o.bytes) || !whole(o.ms)) return null;
  return { kind: o.kind as string, errorKind: o.errorKind as string | null, files: o.files, bytes: o.bytes, ms: o.ms };
}

export async function usage(request: Request, env: Env, email: string, now: Date): Promise<Response> {
  if (!sameOrigin(request)) return json(403, { error: "origin" });
  if (!/^application\/json(;|$)/i.test(request.headers.get("content-type") ?? "")) return json(415, { error: "type" });
  const text = await readCapped(request, LIMITS.usageBody);
  if (text === null) return json(413, { error: "size" });
  const row = parseUsage(text);
  if (!row) return json(400, { error: "invalid" });
  if ((await count(env.DB, now, `usage:${email}`)) > LIMITS.usagePerDay) return json(429, { error: "limit" });
  await logUsage(env.DB, email, now, row);
  return json(200, { ok: true });
}

const EMAIL = /^[^\s@<>"'`,;:\\()[\]]{1,64}@[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})+$/;

/** HMAC-SHA-256 of the address under IP_SALT, hex: the address itself is never stored. */
async function ipHash(ip: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip)));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * `POST /request-access` (public, §8, §9): the form's email and optional note. A size cap, a honeypot field
 * (`website`, which people never see), one pending request per email, 5 per IP address and 30 in all per day, counted
 * atomically. The same answer whether or not the email already had a pending request. It grants nothing.
 */
export async function requestAccess(request: Request, env: Env, now: Date): Promise<Response> {
  if (!sameOrigin(request)) return htmlPage(403, REQUEST_INVALID_PAGE);
  if (!/^application\/x-www-form-urlencoded(;|$)/i.test(request.headers.get("content-type") ?? "")) return htmlPage(415, REQUEST_INVALID_PAGE);
  if (!env.IP_SALT) return htmlPage(503, UNAVAILABLE_PAGE);
  const text = await readCapped(request, LIMITS.requestBody);
  if (text === null) return htmlPage(413, REQUEST_INVALID_PAGE);
  const form = new URLSearchParams(text);
  const names = [...form.keys()];
  if (names.some((n) => !["email", "note", "website"].includes(n)) || new Set(names).size !== names.length) return htmlPage(400, REQUEST_INVALID_PAGE);
  // A filled honeypot is a robot: it is told the same as a person, and nothing is stored or counted.
  if ((form.get("website") ?? "") !== "") return htmlPage(200, REQUEST_RECORDED_PAGE);
  const email = canonicalEmail(form.get("email") ?? "");
  const note = (form.get("note") ?? "").trim();
  if (email.length > 254 || !EMAIL.test(email) || [...note].length > LIMITS.requestNote) return htmlPage(400, REQUEST_INVALID_PAGE);
  const hash = await ipHash(request.headers.get("cf-connecting-ip") ?? "unknown", env.IP_SALT);
  // The address's own count first, so one address past its limit doesn't use up the day's places for everyone.
  if ((await count(env.DB, now, `request-ip:${hash}`)) > LIMITS.requestsPerIp) return htmlPage(429, REQUEST_LIMIT_PAGE);
  if ((await count(env.DB, now, "request-all")) > LIMITS.requestsPerDay) return htmlPage(429, REQUEST_LIMIT_PAGE);
  await addRequest(env.DB, email, note, hash, now);
  // The owner's notification by email (Cloudflare's send_email) needs a zone with Email Routing: with undergit.dev.
  return htmlPage(200, REQUEST_RECORDED_PAGE);
}
