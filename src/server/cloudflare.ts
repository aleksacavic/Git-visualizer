// The Cloudflare API, as the server uses it (docs/architecture.md §9): the "UnderGit members" policy (read and written
// whole, addressed only by the identifiers in configuration), the list of the UnderGit application's policies (read
// only, to warn about any other), the account's Access users (who holds a seat), and the
// portal's numbers (GraphQL analytics for the Pages Functions and the hourly Worker, Access sign-ins, the Access
// audit log). Nothing else in Cloudflare is ever read or written. Platform-free: `fetch` is given (the platform's in
// production, a mock in the tests). Every answer is checked for shape; anything unexpected is an error, never a guess.
import type { Env } from "./env.ts";
import { canonicalEmail } from "./email.ts";

export const API = "https://api.cloudflare.com/client/v4";

/** The policy's fixed name (§9). */
export const POLICY_NAME = "UnderGit members";

/** The hourly Worker's script name (worker/wrangler.template.toml). */
export const WORKER_SCRIPT = "undergit-hourly";

export type CfConfig = { token: string; account: string; app: string; policy: string; pagesScript: string | null };

/** The configuration the Cloudflare calls need, or null when any of it is missing (then nothing is written). */
export function cfConfig(env: Env): CfConfig | null {
  const token = env.CF_API_TOKEN?.trim();
  const account = env.CF_ACCOUNT_ID?.trim();
  const app = env.ACCESS_APP_ID?.trim();
  const policy = env.ACCESS_POLICY_ID?.trim();
  if (!token || !account || !app || !policy) return null;
  // Identifiers go into addresses: hex and hyphens only, so none can reach another path.
  if (![account, app, policy].every((id) => /^[0-9a-f-]{8,64}$/i.test(id))) return null;
  return { token, account, app, policy, pagesScript: env.PAGES_SCRIPT_NAME?.trim() || null };
}

export class CfError extends Error {
  constructor(what: string) {
    super(`Cloudflare: ${what}`);
    this.name = "CfError";
  }
}

const ANSWER_MAX = 4 * 1024 * 1024;

async function call(cfg: CfConfig, f: typeof fetch, method: "GET" | "PUT" | "POST", path: string, body?: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    // A redirect is refused, never followed (Codex CR-7): the server reaches only the Cloudflare API (§9), and the
    // token and a policy body holding approved emails go nowhere else. The fetch rejects, so it reads as unreachable.
    res = await f(`${API}${path}`, {
      method,
      redirect: "error",
      headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json", accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CfError("unreachable");
  }
  const text = await res.text().catch(() => "");
  if (text.length > ANSWER_MAX) throw new CfError("answer too large");
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new CfError(`status ${res.status}, unreadable`);
  }
  if (!res.ok || !isObject(j) || ("success" in j && j.success !== true)) throw new CfError(`status ${res.status}`);
  return j;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const policyPath = (cfg: CfConfig) => `/accounts/${cfg.account}/access/apps/${cfg.app}/policies/${cfg.policy}`;

/** The sign-in list as read from Access now: its emails (canonical, sorted) and how many entries are anything else. */
export type SignInList = { emails: string[]; foreign: number };

/** Reads the "UnderGit members" policy. An include entry that isn't one email, or any exclude or require rule, counts as foreign. */
export async function readSignInList(cfg: CfConfig, f: typeof fetch): Promise<SignInList> {
  const j = await call(cfg, f, "GET", policyPath(cfg));
  const r = j.result;
  if (!isObject(r) || !Array.isArray(r.include)) throw new CfError("policy unreadable");
  const emails = new Set<string>();
  let foreign = 0;
  for (const entry of r.include) {
    const email = isObject(entry) && Object.keys(entry).length === 1 && isObject(entry.email) ? entry.email.email : undefined;
    if (typeof email === "string" && email.includes("@")) emails.add(canonicalEmail(email));
    else foreign++;
  }
  for (const k of ["exclude", "require"] as const) if (Array.isArray(r[k])) foreign += (r[k] as unknown[]).length;
  if (r.decision !== undefined && r.decision !== "allow") foreign++;
  return { emails: [...emails].sort(), foreign };
}

const POLICY_PAGES = 10;

/**
 * The names of the UnderGit application's policies other than "UnderGit members" (the configured one), read only
 * (audit P6-11). Any such policy could let people sign in, and take seats, outside the sign-in list.
 */
export async function readOtherPolicies(cfg: CfConfig, f: typeof fetch): Promise<string[]> {
  const names: string[] = [];
  for (let page = 1; ; page++) {
    const j = await call(cfg, f, "GET", `/accounts/${cfg.account}/access/apps/${cfg.app}/policies?page=${page}&per_page=50`);
    if (!Array.isArray(j.result)) throw new CfError("policies unreadable");
    for (const p of j.result) {
      if (!isObject(p) || typeof p.id !== "string") throw new CfError("policies unreadable");
      if (p.id !== cfg.policy) names.push(typeof p.name === "string" ? p.name : p.id);
    }
    const info = j.result_info;
    const pages = isObject(info) && typeof info.total_pages === "number" ? info.total_pages : 1;
    if (page >= pages) break;
    if (page >= POLICY_PAGES) throw new CfError("too many policies to read");
  }
  return names.sort();
}

/** Writes the policy whole: an allow rule including exactly these emails, nothing excluded or required. */
export async function writeSignInList(cfg: CfConfig, f: typeof fetch, emails: string[]): Promise<void> {
  await call(cfg, f, "PUT", policyPath(cfg), {
    name: POLICY_NAME,
    decision: "allow",
    include: emails.map((email) => ({ email: { email } })),
    exclude: [],
    require: [],
  });
}

/**
 * Who holds one of the account's Zero Trust seats now, from the account's Access users (canonical, sorted). A user
 * holds a seat through Access or through Gateway / WARP, counted once (audit P6-3). Only a listing shown to be
 * complete counts (Codex review 4, CR-2, both rounds): every user must carry an id and both seat flags; no id and no
 * email may appear twice, on one page or across pages; every page must carry its paging details, numbered as asked,
 * with the same page size, total and page count as the first, a count equal to its own length and a page count that
 * follows from the total and the page size; and the users read must add up to the total. Anything less is an error
 * (`seats_unknown`), never a smaller count.
 */
export type Seats = { holding: string[] };

const SEAT_PAGES = 50;
const SEAT_PER_PAGE = 100;
const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

export async function readSeats(cfg: CfConfig, f: typeof fetch): Promise<Seats> {
  const holding = new Set<string>();
  const ids = new Set<string>();
  const emails = new Set<string>();
  let paging: { total: number; pages: number; per: number } | null = null;
  const incomplete = () => new CfError("users listing incomplete");
  for (let page = 1; ; page++) {
    const j = await call(cfg, f, "GET", `/accounts/${cfg.account}/access/users?page=${page}&per_page=${SEAT_PER_PAGE}`);
    if (!Array.isArray(j.result)) throw new CfError("users unreadable");
    for (const u of j.result) {
      if (!isObject(u) || typeof u.id !== "string" || !u.id || typeof u.email !== "string" || typeof u.access_seat !== "boolean" || typeof u.gateway_seat !== "boolean") throw new CfError("users unreadable");
      const email = canonicalEmail(u.email);
      if (ids.has(u.id) || emails.has(email)) throw incomplete();
      ids.add(u.id);
      emails.add(email);
      if (u.access_seat || u.gateway_seat) holding.add(email);
    }
    const info = j.result_info;
    if (!isObject(info) || info.page !== page || !whole(info.count) || info.count !== j.result.length) throw incomplete();
    if (!whole(info.total_count) || !whole(info.total_pages) || !whole(info.per_page) || info.per_page < 1) throw incomplete();
    if (paging === null) {
      paging = { total: info.total_count, pages: info.total_pages, per: info.per_page };
      if (paging.pages !== Math.max(1, Math.ceil(paging.total / paging.per))) throw incomplete();
    } else if (info.total_count !== paging.total || info.total_pages !== paging.pages || info.per_page !== paging.per) throw incomplete();
    if (page < paging.pages && j.result.length !== paging.per) throw incomplete();
    if (page >= paging.pages) break;
    if (page >= SEAT_PAGES) throw new CfError("too many users to read");
  }
  if (ids.size !== paging.total) throw incomplete();
  return { holding: [...holding].sort() };
}

// The portal's numbers (AR-10). Each is read on its own, so one that is unavailable doesn't hide the others.

const DAY_MS = 86_400_000;

async function graphql(cfg: CfConfig, f: typeof fetch, query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
  const j = await call(cfg, f, "POST", "/graphql", { query, variables });
  if (Array.isArray(j.errors) && j.errors.length > 0) throw new CfError("analytics refused");
  const account = isObject(j.data) && isObject(j.data.viewer) && Array.isArray(j.data.viewer.accounts) ? j.data.viewer.accounts[0] : undefined;
  if (!isObject(account)) throw new CfError("analytics unreadable");
  return account;
}

const num = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new CfError("analytics unreadable");
  return v;
};
const rows = (v: unknown): Record<string, unknown>[] => {
  if (!Array.isArray(v) || !v.every(isObject)) throw new CfError("analytics unreadable");
  return v as Record<string, unknown>[];
};
const date = (r: Record<string, unknown>): string => {
  const d = isObject(r.dimensions) ? r.dimensions.date : undefined;
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new CfError("analytics unreadable");
  return d;
};

/** Requests and compute of UnderGit's Pages Functions, by UTC day. CPU time is per request, in microseconds. */
export type PagesDay = { date: string; requests: number; errors: number; subrequests: number; wallTimeUs: number; cpuP50Us: number; cpuP99Us: number };
/** The hourly Worker's runs, by UTC day. */
export type WorkerDay = { date: string; requests: number; errors: number; cpuTimeUs: number };
/** Access sign-ins to UnderGit's application, by UTC day: let in and refused. */
export type SignInDay = { date: string; allowed: number; refused: number };
/** One entry of the Access audit log for UnderGit's application. */
export type SignInEntry = { email: string; allowed: boolean; at: string };

export type Period = { from: string; to: string };
/** The numbers' periods: the analytics over 30 days, sign-in counts over 7 days (the dataset's widest query), the
 * audit log over the last 24 hours (what Cloudflare keeps on the Free plan, according to its documentation). */
export function periods(now: Date): { usage: Period; signIns: Period; log: Period } {
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const to = iso(now.getTime());
  return { usage: { from: iso(now.getTime() - 30 * DAY_MS), to }, signIns: { from: iso(now.getTime() - 7 * DAY_MS + 60_000), to }, log: { from: iso(now.getTime() - DAY_MS), to } };
}

export async function pagesNumbers(cfg: CfConfig, f: typeof fetch, p: Period): Promise<PagesDay[]> {
  if (!cfg.pagesScript) throw new CfError("PAGES_SCRIPT_NAME not set");
  const a = await graphql(
    cfg,
    f,
    `query($a: String!, $from: Time!, $to: Time!, $s: String!) { viewer { accounts(filter: { accountTag: $a }) {
  rows: pagesFunctionsInvocationsAdaptiveGroups(limit: 100, filter: { datetime_geq: $from, datetime_leq: $to, scriptName: $s }, orderBy: [date_ASC]) {
    sum { requests errors subrequests wallTime } quantiles { cpuTimeP50 cpuTimeP99 } dimensions { date } } } } }`,
    { a: cfg.account, from: p.from, to: p.to, s: cfg.pagesScript },
  );
  return rows(a.rows).map((r) => {
    const s = isObject(r.sum) ? r.sum : {};
    const q = isObject(r.quantiles) ? r.quantiles : {};
    return { date: date(r), requests: num(s.requests), errors: num(s.errors), subrequests: num(s.subrequests), wallTimeUs: num(s.wallTime), cpuP50Us: num(q.cpuTimeP50), cpuP99Us: num(q.cpuTimeP99) };
  });
}

export async function workerNumbers(cfg: CfConfig, f: typeof fetch, p: Period): Promise<WorkerDay[]> {
  const a = await graphql(
    cfg,
    f,
    `query($a: String!, $from: Time!, $to: Time!, $s: String!) { viewer { accounts(filter: { accountTag: $a }) {
  rows: workersInvocationsAdaptive(limit: 100, filter: { datetime_geq: $from, datetime_leq: $to, scriptName: $s }, orderBy: [date_ASC]) {
    sum { requests errors cpuTimeUs } dimensions { date } } } } }`,
    { a: cfg.account, from: p.from, to: p.to, s: WORKER_SCRIPT },
  );
  const byDay = new Map<string, WorkerDay>();
  for (const r of rows(a.rows)) {
    const s = isObject(r.sum) ? r.sum : {};
    const d = date(r);
    const was = byDay.get(d) ?? { date: d, requests: 0, errors: 0, cpuTimeUs: 0 };
    byDay.set(d, { date: d, requests: was.requests + num(s.requests), errors: was.errors + num(s.errors), cpuTimeUs: was.cpuTimeUs + num(s.cpuTimeUs) });
  }
  return [...byDay.values()].sort((x, y) => x.date.localeCompare(y.date));
}

export async function signInCounts(cfg: CfConfig, f: typeof fetch, p: Period): Promise<SignInDay[]> {
  const a = await graphql(
    cfg,
    f,
    `query($a: String!, $from: Time!, $to: Time!, $app: String!) { viewer { accounts(filter: { accountTag: $a }) {
  rows: accessLoginRequestsAdaptiveGroups(limit: 100, filter: { datetime_geq: $from, datetime_leq: $to, appId: $app }, orderBy: [date_ASC]) {
    count dimensions { date isSuccessfulLogin } } } } }`,
    { a: cfg.account, from: p.from, to: p.to, app: cfg.app },
  );
  const byDay = new Map<string, SignInDay>();
  for (const r of rows(a.rows)) {
    const d = date(r);
    const ok = isObject(r.dimensions) ? r.dimensions.isSuccessfulLogin : undefined;
    if (ok !== 0 && ok !== 1 && ok !== true && ok !== false) throw new CfError("analytics unreadable");
    const was = byDay.get(d) ?? { date: d, allowed: 0, refused: 0 };
    if (ok === 1 || ok === true) was.allowed += num(r.count);
    else was.refused += num(r.count);
    byDay.set(d, was);
  }
  return [...byDay.values()].sort((x, y) => x.date.localeCompare(y.date));
}

const LOG_MAX = 1000;

/** The Access audit log's entries for UnderGit's application in the period, newest first. */
export async function signInLog(cfg: CfConfig, f: typeof fetch, p: Period): Promise<SignInEntry[]> {
  const q = new URLSearchParams({ since: p.from, until: p.to, limit: String(LOG_MAX), direction: "desc" });
  const j = await call(cfg, f, "GET", `/accounts/${cfg.account}/access/logs/access_requests?${q}`);
  if (!Array.isArray(j.result)) throw new CfError("log unreadable");
  const out: SignInEntry[] = [];
  for (const e of j.result) {
    if (!isObject(e) || typeof e.app_uid !== "string" || typeof e.created_at !== "string" || typeof e.allowed !== "boolean") throw new CfError("log unreadable");
    if (e.app_uid !== cfg.app) continue;
    out.push({ email: typeof e.user_email === "string" ? canonicalEmail(e.user_email) : "", allowed: e.allowed, at: e.created_at });
  }
  return out;
}
