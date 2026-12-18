// The owner portal's APIs, `/api/admin/*` (docs/architecture.md §9; the middleware lets only the owner reach them, and
// answers 404 to anyone else):
//   GET  /api/admin/requests                 the access requests
//   POST /api/admin/requests/approve         { id, version }    approve a pending request (an `active` grant)
//   POST /api/admin/requests/decline         { id }             decline it (grants nothing)
//   GET  /api/admin/people                   D1's people, with the sign-in list and seats as read from Cloudflare now
//   POST /api/admin/people/add               { email, version } approve someone directly
//   POST /api/admin/people/remove            { email, version } remove someone (D1 only decides; then the rewrite)
//   POST /api/admin/sign-in-list/rewrite     {}                 rewrite the sign-in list from D1 now
//   GET  /api/admin/usage                    usage by day and by person, the last 30 days
//   GET  /api/admin/cloudflare               requests and compute, Access sign-ins; each "unavailable" when it is
// A write needs the site's own Origin, a JSON body (capped at 1 KB, a strict schema) and the portal's own header
// (`X-UnderGit-Portal: 1`), which a form or a cross-site page can't send. `version` is the person's grant version as
// the portal showed it (0 for no row): a change made since by anyone else is refused with "changed" (reload).
import { json, sameOrigin } from "./api.ts";
import { readCapped } from "./body.ts";
import { cfConfig, pagesNumbers, periods, signInCounts, signInLog, workerNumbers, type CfConfig, type Period } from "./cloudflare.ts";
import type { Env } from "./env.ts";
import { approve, peopleView, remove, rewriteSignInList, type Change } from "./membership.ts";
import { emailHash } from "./email.ts";
import { declineRequest, listRequests, pendingRequest, recordOwner, usageSince } from "./store.ts";

export const PORTAL_HEADER = "x-undergit-portal";
const BODY_CAP = 1024;
const DAY_MS = 86_400_000;
export const USAGE_DAYS = 30;

type Ctx = { env: Env; fetch: typeof fetch; now: () => Date };

/** The write checks: same origin, JSON, the portal's header; then the capped body, which must be one JSON object. */
async function writeBody(request: Request): Promise<Record<string, unknown> | Response> {
  if (!sameOrigin(request) || request.headers.get(PORTAL_HEADER) !== "1") return json(403, { error: "origin" });
  if (!/^application\/json(;|$)/i.test(request.headers.get("content-type") ?? "")) return json(415, { error: "type" });
  const text = await readCapped(request, BODY_CAP);
  if (text === null) return json(413, { error: "size" });
  try {
    const v: unknown = JSON.parse(text);
    if (v !== null && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // refused below
  }
  return json(400, { error: "invalid" });
}

const exactly = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).sort().join(",") === [...keys].sort().join(",");
const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

const STATUS: Record<string, number> = { invalid: 400, owner: 403, changed: 409, busy: 409, allocation_full: 409, seats_unknown: 503, no_account_seats: 409, other_policies: 409, not_configured: 503 };
const answer = (c: Change): Response => (c.ok ? json(200, c) : json(STATUS[c.error] ?? 400, { error: c.error }));

export async function admin(request: Request, path: string, ctx: Ctx): Promise<Response> {
  const route = path.slice("/api/admin".length);
  const method = request.method;
  const get = method === "GET" || method === "HEAD";
  // Only the owner, signed in through Access, gets here (the middleware). When the portal loads its people, D1 learns
  // whose email the hourly Worker must carry before it writes the sign-in list (audit P6-11). Writes never touch it.
  if (route === "/people" && get && ctx.env.OWNER_EMAIL?.trim()) await recordOwner(ctx.env.DB, await emailHash(ctx.env.OWNER_EMAIL), ctx.now());
  switch (route) {
    case "/requests":
      if (!get) return json(405, { error: "method" });
      return json(200, { requests: await listRequests(ctx.env.DB) });
    case "/people":
      if (!get) return json(405, { error: "method" });
      return json(200, await peopleView(ctx.env, ctx.fetch, ctx.now));
    case "/usage": {
      if (!get) return json(405, { error: "method" });
      const since = new Date(ctx.now().getTime() - USAGE_DAYS * DAY_MS);
      return json(200, { since: since.toISOString(), ...(await usageSince(ctx.env.DB, since)) });
    }
    case "/cloudflare":
      if (!get) return json(405, { error: "method" });
      return json(200, await cloudflareNumbers(ctx));
  }
  if (!["/requests/approve", "/requests/decline", "/people/add", "/people/remove", "/sign-in-list/rewrite"].includes(route)) return json(404, { error: "not_found" });
  if (method !== "POST") return json(405, { error: "method" });
  const body = await writeBody(request);
  if (body instanceof Response) return body;
  switch (route) {
    case "/requests/approve": {
      if (!exactly(body, ["id", "version"]) || !whole(body.id) || !whole(body.version)) return json(400, { error: "invalid" });
      const r = await pendingRequest(ctx.env.DB, body.id);
      if (!r) return json(409, { error: "changed" });
      return answer(await approve(ctx.env, ctx.fetch, { email: r.email, version: body.version, requestId: r.id }, ctx.now()));
    }
    case "/requests/decline": {
      if (!exactly(body, ["id"]) || !whole(body.id)) return json(400, { error: "invalid" });
      return (await declineRequest(ctx.env.DB, body.id)) ? json(200, { ok: true }) : json(409, { error: "changed" });
    }
    case "/people/add":
    case "/people/remove": {
      if (!exactly(body, ["email", "version"]) || typeof body.email !== "string" || body.email.length > 320 || !whole(body.version)) return json(400, { error: "invalid" });
      const input = { email: body.email, version: body.version };
      return answer(route === "/people/add" ? await approve(ctx.env, ctx.fetch, input, ctx.now()) : await remove(ctx.env, ctx.fetch, input, ctx.now()));
    }
    default: {
      if (!exactly(body, [])) return json(400, { error: "invalid" });
      return json(200, { signInList: await rewriteSignInList(ctx.env, ctx.fetch) });
    }
  }
}

/** A number the portal shows, or why it can't (never zero in its place, AR-10). */
type Number_<T> = { state: "ok"; period: Period; rows: T } | { state: "unavailable"; period: Period; reason: string };

async function number<T>(cfg: CfConfig | null, period: Period, fn: (c: CfConfig) => Promise<T>): Promise<Number_<T>> {
  if (!cfg) return { state: "unavailable", period, reason: "not configured" };
  try {
    return { state: "ok", period, rows: await fn(cfg) };
  } catch (e) {
    return { state: "unavailable", period, reason: e instanceof Error ? e.message.replace(/^Cloudflare: /, "") : "error" };
  }
}

async function cloudflareNumbers(ctx: Ctx) {
  const cfg = cfConfig(ctx.env);
  const p = periods(ctx.now());
  const [pages, worker, signIns, log] = await Promise.all([
    number(cfg, p.usage, (c) => pagesNumbers(c, ctx.fetch, p.usage)),
    number(cfg, p.usage, (c) => workerNumbers(c, ctx.fetch, p.usage)),
    number(cfg, p.signIns, (c) => signInCounts(c, ctx.fetch, p.signIns)),
    number(cfg, p.log, (c) => signInLog(c, ctx.fetch, p.log)),
  ]);
  return { readAt: ctx.now().toISOString(), pages, worker, signIns, log };
}
