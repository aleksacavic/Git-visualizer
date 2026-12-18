// Who can log in (docs/architecture.md §9): D1 decides; the "UnderGit members" policy only admits the approved to
// sign-in. This module holds the membership formula (one way everywhere), the two changes (approve, remove), each one
// conditional D1 batch serialized by the revision row (AR-27), and the sign-in list rewrite: the owner plus every
// `active` grant, written whole from D1, read back, rewritten up to three more times when it differs from D1's
// current state, and left to the hourly Worker past that. The order is always D1 first, then the rewrite.
import { cfConfig, readOtherPolicies, readSeats, readSignInList, writeSignInList, type CfConfig, type Seats, type SignInList } from "./cloudflare.ts";
import { seatSetting, type Env } from "./env.ts";
import { canonicalEmail, validEmail } from "./email.ts";
import { activeEmails, commitApproval, commitRemoval, pendingRequest, readMembership, type Grant } from "./store.ts";

/** Rewrites after the first, when the read-back differs from D1 (§9: "up to three times"). */
export const REWRITE_RETRIES = 3;

/** members = unique({OWNER_EMAIL} ∪ active grant emails), canonical, the owner counted once; sorted. */
export function membersOf(owner: string, active: Iterable<string>): string[] {
  return [...new Set([canonicalEmail(owner), ...[...active].map(canonicalEmail)])].sort();
}

const ownerOf = (env: Env): string | null => (env.OWNER_EMAIL?.trim() ? canonicalEmail(env.OWNER_EMAIL) : null);

/** may_take = (proposed ∪ listed) minus the emails that already hold an account seat. */
export function mayTake(proposed: Iterable<string>, listed: Iterable<string>, holding: Iterable<string>): string[] {
  const held = new Set(holding);
  return [...new Set([...proposed, ...listed])].filter((e) => !held.has(e)).sort();
}

export type RewriteState = "in-step" | "out-of-step" | "failed" | "not-configured";
export type Rewrite = { state: RewriteState; writes: number };

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The sign-in list rewrite: always the whole list from D1's state at the time, then a read-back compared with D1's
 * current state. Used after every approval and removal and by the hourly Worker, whether or not anything changed.
 */
export async function rewriteSignInList(env: Env, f: typeof fetch): Promise<Rewrite> {
  const cfg = cfConfig(env);
  const owner = ownerOf(env);
  if (!cfg || !owner) return { state: "not-configured", writes: 0 };
  let writes = 0;
  try {
    for (;;) {
      await writeSignInList(cfg, f, membersOf(owner, await activeEmails(env.DB)));
      writes++;
      const read = await readSignInList(cfg, f);
      const now = membersOf(owner, await activeEmails(env.DB));
      if (read.foreign === 0 && same(read.emails, now)) return { state: "in-step", writes };
      if (writes > REWRITE_RETRIES) return { state: "out-of-step", writes };
    }
  } catch {
    return { state: "failed", writes };
  }
}

export type Refusal = "invalid" | "owner" | "changed" | "busy" | "allocation_full" | "seats_unknown" | "no_account_seats" | "other_policies" | "not_configured";
export type Change = { ok: true; revision: number; signInList: Rewrite } | { ok: false; error: Refusal };

/** The outside reads an approval needs, observed just before the batch. Null when any can't be read. */
async function outside(cfg: CfConfig | null, f: typeof fetch): Promise<{ seats: Seats; list: SignInList; others: string[] } | null> {
  if (!cfg) return null;
  try {
    const [seats, list, others] = await Promise.all([readSeats(cfg, f), readSignInList(cfg, f), readOtherPolicies(cfg, f)]);
    // A rule that isn't one email could admit anyone: the people who could take a seat can't be counted.
    if (list.foreign > 0) return null;
    return { seats, list, others };
  } catch {
    return null;
  }
}

export type ApproveInput = { email: string; version: number; requestId?: number };

/**
 * Approves one person: the owner refused first, before D1; then from fresh reads the allocation (proposed against
 * UNDERGIT_SEATS) and the account (free seats against may_take), then the conditional batch. If the revision moved,
 * nothing was written and it is evaluated again once from fresh reads, then refused. D1 first, then the rewrite.
 */
export async function approve(env: Env, f: typeof fetch, input: ApproveInput, now: Date): Promise<Change> {
  const owner = ownerOf(env);
  const email = canonicalEmail(input.email);
  if (!owner) return { ok: false, error: "not_configured" };
  if (email === owner) return { ok: false, error: "owner" };
  if (!validEmail(email)) return { ok: false, error: "invalid" };
  const allocation = seatSetting(env.UNDERGIT_SEATS);
  const limit = seatSetting(env.ACCOUNT_SEATS);
  const cfg = cfConfig(env);
  for (let attempt = 0; attempt < 2; attempt++) {
    // A request declined (or approved) meanwhile, in another tab, is a change: nothing more is read or written (CR-1).
    if (input.requestId !== undefined && !(await pendingRequest(env.DB, input.requestId))) return { ok: false, error: "changed" };
    const m = await readMembership(env.DB);
    const g = m.grants.find((x) => x.email === email);
    if ((g?.version ?? 0) !== input.version || g?.state === "active") return { ok: false, error: "changed" };
    const proposed = membersOf(owner, [...active(m.grants), email]);
    if (allocation === null) return { ok: false, error: "seats_unknown" };
    if (proposed.length > allocation) return { ok: false, error: "allocation_full" };
    const o = await outside(cfg, f);
    if (!o || limit === null) return { ok: false, error: "seats_unknown" };
    // Another policy on the application could admit people outside the list: no approval until it is gone (P6-11).
    if (o.others.length > 0) return { ok: false, error: "other_policies" };
    const free = limit - o.seats.holding.length;
    if (free < mayTake(proposed, o.list.emails, o.seats.holding).length) return { ok: false, error: "no_account_seats" };
    const written = await commitApproval(env.DB, { email, version: input.version, revision: m.revision, owner, allocation, now, ...(input.requestId === undefined ? {} : { requestId: input.requestId }) });
    if (written) return { ok: true, revision: m.revision + 1, signInList: await rewriteSignInList(env, f) };
  }
  if (input.requestId !== undefined && !(await pendingRequest(env.DB, input.requestId))) return { ok: false, error: "changed" };
  return { ok: false, error: "busy" };
}

/** Removes one person: the owner refused first; D1 first (refused at once on their next request), then the rewrite. Never blocked by seats or the allocation. */
export async function remove(env: Env, f: typeof fetch, input: { email: string; version: number }, now: Date): Promise<Change> {
  const owner = ownerOf(env);
  const email = canonicalEmail(input.email);
  if (!owner) return { ok: false, error: "not_configured" };
  if (email === owner) return { ok: false, error: "owner" };
  if (!validEmail(email)) return { ok: false, error: "invalid" };
  for (let attempt = 0; attempt < 2; attempt++) {
    const m = await readMembership(env.DB);
    const g = m.grants.find((x) => x.email === email);
    if (!g || g.version !== input.version || g.state !== "active") return { ok: false, error: "changed" };
    if (await commitRemoval(env.DB, { email, version: input.version, revision: m.revision, now }))
      return { ok: true, revision: m.revision + 1, signInList: await rewriteSignInList(env, f) };
  }
  return { ok: false, error: "busy" };
}

const active = (grants: Grant[]) => grants.filter((g) => g.state === "active").map((g) => g.email);

export type ListMark = "on" | "off" | "unknown";
export type SeatMark = "holds" | "none" | "unknown";
export type Person = { email: string; state: "owner" | "active" | "removed"; version: number; updated: string | null; list: ListMark; seat: SeatMark };
export type Warning = "list_out_of_step" | "list_has_non_members" | "list_missing_members" | "list_foreign_rules" | "account_seats_short" | "allocation_over" | "removed_holding_seats" | "list_unreadable" | "seats_unreadable" | "other_policies" | "policies_unreadable";

export type PeopleView = {
  revision: number;
  owner: string;
  allocation: number | null;
  members: number;
  people: Person[];
  signInList: { readAt: string | null; emails: string[] | null; extra: string[]; missing: string[]; foreign: number; inStep: boolean | null };
  seats: { readAt: string | null; limit: number | null; used: number | null; free: number | null; mayTake: number | null; removedHolding: string[] };
  /** The application's policies other than "UnderGit members", as read now; null when they couldn't be read. */
  accessApp: { readAt: string | null; otherPolicies: string[] | null };
  warnings: Warning[];
};

/**
 * What the portal shows about people (AR-26): D1's state, and the sign-in list and seats as read from Cloudflare now,
 * with the time they were read. The list is never inferred from past writes; what can't be read is "unknown".
 */
export async function peopleView(env: Env, f: typeof fetch, now: () => Date): Promise<PeopleView> {
  const owner = ownerOf(env);
  if (!owner) throw new Error("OWNER_EMAIL not set");
  const m = await readMembership(env.DB);
  const members = membersOf(owner, active(m.grants));
  const cfg = cfConfig(env);
  const read = async <T>(fn: (c: CfConfig) => Promise<T>): Promise<{ value: T; at: string } | null> => {
    if (!cfg) return null;
    try {
      const value = await fn(cfg);
      return { value, at: now().toISOString() };
    } catch {
      return null;
    }
  };
  const [list, seats, others] = await Promise.all([read((c) => readSignInList(c, f)), read((c) => readSeats(c, f)), read((c) => readOtherPolicies(c, f))]);
  const listed = list ? new Set(list.value.emails) : null;
  const held = seats ? new Set(seats.value.holding) : null;
  const mark = (e: string): [ListMark, SeatMark] => [listed ? (listed.has(e) ? "on" : "off") : "unknown", held ? (held.has(e) ? "holds" : "none") : "unknown"];
  const people: Person[] = [{ email: owner, state: "owner", version: 0, updated: null, list: mark(owner)[0], seat: mark(owner)[1] }];
  for (const g of m.grants) if (g.email !== owner) people.push({ email: g.email, state: g.state, version: g.version, updated: g.updated, list: mark(g.email)[0], seat: mark(g.email)[1] });
  const allocation = seatSetting(env.UNDERGIT_SEATS);
  const limit = seatSetting(env.ACCOUNT_SEATS);
  const memberSet = new Set(members);
  const extra = list ? list.value.emails.filter((e) => !memberSet.has(e)) : [];
  const missing = list ? members.filter((e) => !listed!.has(e)) : [];
  const take = list && seats ? mayTake(members, list.value.emails, seats.value.holding).length : null;
  const used = seats ? seats.value.holding.length : null;
  const free = used !== null && limit !== null ? limit - used : null;
  const removedHolding = held ? m.grants.filter((g) => g.state === "removed" && g.email !== owner && held.has(g.email)).map((g) => g.email) : [];
  const warnings: Warning[] = [];
  if (!list) warnings.push("list_unreadable");
  if (!seats || limit === null) warnings.push("seats_unreadable");
  const inStep = list ? extra.length === 0 && missing.length === 0 && list.value.foreign === 0 : null;
  if (inStep === false) warnings.push("list_out_of_step");
  if (extra.length) warnings.push("list_has_non_members");
  if (missing.length) warnings.push("list_missing_members");
  if (list && list.value.foreign) warnings.push("list_foreign_rules");
  if (free !== null && take !== null && free < take) warnings.push("account_seats_short");
  if (allocation !== null && members.length > allocation) warnings.push("allocation_over");
  if (removedHolding.length) warnings.push("removed_holding_seats");
  if (!others) warnings.push("policies_unreadable");
  else if (others.value.length) warnings.push("other_policies");
  return {
    revision: m.revision,
    owner,
    allocation,
    members: members.length,
    people,
    signInList: { readAt: list?.at ?? null, emails: list?.value.emails ?? null, extra, missing, foreign: list?.value.foreign ?? 0, inStep },
    seats: { readAt: seats?.at ?? null, limit, used, free, mayTake: take, removedHolding },
    accessApp: { readAt: others?.at ?? null, otherPolicies: others?.value ?? null },
    warnings,
  };
}
