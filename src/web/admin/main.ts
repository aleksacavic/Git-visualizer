// The owner portal, /admin/ (docs/architecture.md §9, docs/06-public-site-plan.md §6): plain TypeScript, no framework.
// Access requests (approve, decline), who can log in (D1's people, the sign-in list and seats as read from Cloudflare
// when the page loads, with the time they were read; add, remove, rewrite now), usage, and Cloudflare's numbers. Every
// stored value and every value from Cloudflare is set as text only (`el` and `textContent`), never as HTML. Writes go to
// `/api/admin/*` as JSON with the portal's own header; a refusal is said in words and the page reloads its data.
import { canonicalEmail, validEmail } from "../../server/email.ts";
import type { PeopleView, Person, Warning } from "../../server/membership.ts";
import type { PagesDay, Period, SignInDay, SignInEntry, WorkerDay } from "../../server/cloudflare.ts";
import type { RequestRow, UsageDay, UsagePerson } from "../../server/store.ts";
import { $, button, el, say, when } from "../app/ui/dom.ts";

type Numbered<T> = { state: "ok"; period: Period; rows: T } | { state: "unavailable"; period: Period; reason: string };
type CloudflareView = { readAt: string; pages: Numbered<PagesDay[]>; worker: Numbered<WorkerDay[]>; signIns: Numbered<SignInDay[]>; log: Numbered<SignInEntry[]> };
type UsageView = { since: string; byDay: UsageDay[]; byPerson: UsagePerson[] };

const REFUSED: Record<string, string> = {
  owner: "The owner can't be changed here: that is the OWNER_EMAIL secret.",
  changed: "This changed since the page loaded. The page has been reloaded; try again if it's still needed.",
  busy: "Someone else changed the list; try again.",
  allocation_full: "UnderGit's seat allocation is full. Remove someone, or raise UNDERGIT_SEATS.",
  no_account_seats: "The account hasn't enough free Zero Trust seats for everyone who could still take one.",
  seats_unknown: "Can't check seats right now; try after the next rewrite.",
  not_configured: "The server isn't configured for this yet.",
  invalid: "That isn't one email address.",
  other_policies: "Approvals are refused while the UnderGit application has a policy besides \"UnderGit members\". Remove it in Cloudflare's dashboard.",
  origin: "The request was refused (it must come from this page).",
  unavailable: "UnderGit's database couldn't be reached. Try again.",
};

const REWRITE: Record<string, string> = {
  "in-step": "The sign-in list now matches.",
  "out-of-step": "The sign-in list still differs after four writes; the hourly rewrite will retry.",
  failed: "The sign-in list couldn't be written; the hourly rewrite will retry. UnderGit's own list already decides.",
  "not-configured": "The sign-in list isn't configured (no Cloudflare token), so it wasn't written.",
};

const WARN: Record<Warning, string> = {
  list_out_of_step: "The sign-in list is out of step with UnderGit's list; the next rewrite will retry.",
  list_has_non_members: "The sign-in list holds people who are no longer members. They can still complete sign-in and take a seat, though UnderGit refuses every request of theirs.",
  list_missing_members: "Some approved people aren't on the sign-in list yet, so they can't sign in yet.",
  list_foreign_rules: "The sign-in list holds rules that aren't single emails. The next rewrite replaces them.",
  account_seats_short: "The account has fewer free seats than the people who could still take one. An approved person may be blocked at sign-in.",
  allocation_over: "More people are approved than UnderGit's allocation. Removals work; approvals are refused until it fits.",
  removed_holding_seats: "Some removed people still hold a seat. Only removing them in Cloudflare's dashboard frees it.",
  list_unreadable: "The sign-in list couldn't be read just now.",
  seats_unreadable: "The account's seats couldn't be read just now.",
  other_policies: "The UnderGit application in Cloudflare Access has a policy besides \"UnderGit members\", which could let people sign in without being on the list. Approvals are refused until it is removed in Cloudflare's dashboard.",
  policies_unreadable: "The UnderGit application's policies couldn't be read just now, so approvals are refused.",
};

let people: PeopleView | null = null;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as T;
}

/** A write, as the server requires it: same origin (the browser's), JSON, and the portal's own header. */
async function write(path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(path, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-UnderGit-Portal": "1" }, body: JSON.stringify(body) });
  let answer: Record<string, unknown> = {};
  try {
    answer = (await res.json()) as Record<string, unknown>;
  } catch {
    // said below
  }
  if (!res.ok) throw new Error(REFUSED[String(answer.error)] ?? `Refused (${res.status}).`);
  return answer;
}

async function act(fn: () => Promise<Record<string, unknown>>, done: string): Promise<void> {
  say($("message"), "Working…");
  try {
    const r = await fn();
    const list = (r.signInList as { state?: string } | undefined)?.state;
    say($("message"), [done, list ? REWRITE[list] ?? "" : ""].filter(Boolean).join(" "));
  } catch (e) {
    say($("message"), e instanceof Error ? e.message : "Refused.");
  }
  await load();
}

const table = (head: (string | [string, "num"])[], rows: Node[][]): HTMLElement =>
  el("div", { class: "table-wrap" }, el("table", { class: "data" },
    el("thead", {}, el("tr", {}, ...head.map((h) => (Array.isArray(h) ? el("th", { class: "num" }, h[0]) : el("th", {}, h))))),
    el("tbody", {}, ...rows.map((cells) => el("tr", {}, ...cells)))));
const td = (text: string, num = false) => el("td", num ? { class: "num" } : {}, text);
const cell = (...children: (Node | string)[]) => el("td", {}, ...children);
const badge = (text: string, kind: "ok" | "info" | "warn" | "fail" | "neutral") => el("span", { class: `badge badge-${kind}` }, text);
const n = (v: number) => v.toLocaleString("en-GB");
const ms = (us: number) => `${(us / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })} ms`;
const period = (p: Period) => `${when(p.from)} to ${when(p.to)}`;
const empty = (text: string) => el("p", { class: "app-empty" }, text);

function renderRequests(list: RequestRow[]): void {
  const box = $("requests-body");
  box.replaceChildren();
  const pending = list.filter((r) => r.status === "pending");
  const earlier = list.filter((r) => r.status !== "pending");
  if (!pending.length) box.append(empty("No pending requests."));
  else
    box.append(table(["Email", "Note", "Received", ""], pending.map((r) => [
      td(r.email), td(r.note || "—"), td(when(r.created)),
      cell(el("span", { class: "app-item-actions" },
        button("Approve", () => void act(() => write("/api/admin/requests/approve", { id: r.id, version: versionOf(r.email) }), `Approved ${r.email}.`), { class: "app-button app-button-primary" }),
        button("Decline", () => void act(() => write("/api/admin/requests/decline", { id: r.id }), `Declined ${r.email}.`)))),
    ])));
  if (earlier.length)
    box.append(el("details", { class: "more" }, el("summary", {}, `Earlier requests (${earlier.length}), kept 90 days`),
      el("div", { class: "more-body" }, table(["Email", "Note", "Received", "Outcome"], earlier.map((r) => [td(r.email), td(r.note || "—"), td(when(r.created)), cell(badge(r.status, r.status === "approved" ? "ok" : "neutral"))])))));
}

const versionOf = (email: string) => people?.people.find((p) => p.email === email)?.version ?? 0;

function listMark(p: Person): Node {
  return p.list === "on" ? badge("on the sign-in list", "ok") : p.list === "off" ? badge("not on it", p.state === "removed" ? "neutral" : "warn") : badge("unknown", "neutral");
}

function seatMark(p: Person): Node {
  return p.seat === "holds" ? badge("holds a seat", p.state === "removed" ? "warn" : "info") : p.seat === "none" ? badge("no seat yet", "neutral") : badge("unknown", "neutral");
}

function renderPeople(v: PeopleView): void {
  const box = $("people-body");
  box.replaceChildren();
  const tile = (label: string, value: string, sub: string) => el("div", { class: "tile" }, el("span", { class: "tile-label" }, label), el("span", { class: "tile-value" }, value), el("span", { class: "tile-sub" }, sub));
  const s = v.seats;
  box.append(el("div", { class: "tiles admin-tiles" },
    tile("UnderGit's allocation", v.allocation === null ? "not set" : `${n(v.members)} of ${n(v.allocation)}`, "approved people, the owner included"),
    tile("Account seats free", s.free === null ? "unknown" : n(s.free), s.used === null || s.limit === null ? "the seat data couldn't be read" : `${n(s.used)} of ${n(s.limit)} held across the account; read ${when(s.readAt)}`),
    tile("Could still take a seat", s.mayTake === null ? "unknown" : n(s.mayTake), "approved or listed, without a seat yet"),
    tile("Sign-in list", v.signInList.inStep === null ? "unknown" : v.signInList.inStep ? "in step" : "out of step", v.signInList.readAt ? `read ${when(v.signInList.readAt)}` : "couldn't be read"),
  ));
  const named = (w: Warning) => (w === "other_policies" && v.accessApp.otherPolicies?.length ? ` Found: ${v.accessApp.otherPolicies.join(", ")}.` : "");
  for (const w of v.warnings) box.append(el("div", { class: "banner banner-amber" }, el("p", {}, WARN[w] + named(w))));
  if (v.signInList.extra.length) box.append(el("p", { class: "note" }, `On the sign-in list but not members: ${v.signInList.extra.join(", ")}.`));
  if (v.seats.removedHolding.length) box.append(el("p", { class: "note" }, `Removed, still holding a seat: ${v.seats.removedHolding.join(", ")}. To free a seat: Cloudflare dashboard → Zero Trust → Settings → Users → the user → Remove (this affects all of the account's applications).`));
  box.append(table(["Email", "State", "Sign-in list", "Seat", "Since", ""], v.people.map((p) => [
    td(p.email),
    cell(p.state === "owner" ? badge("owner", "info") : p.state === "active" ? badge("approved", "ok") : badge("removed", "neutral")),
    cell(listMark(p)),
    cell(seatMark(p)),
    td(p.updated ? when(p.updated) : "—"),
    cell(p.state === "active"
      ? button("Remove", () => void act(() => write("/api/admin/people/remove", { email: p.email, version: p.version }), `Removed ${p.email}: refused from their next request.`))
      : p.state === "removed"
        ? button("Approve again", () => void act(() => write("/api/admin/people/add", { email: p.email, version: p.version }), `Approved ${p.email}.`))
        : el("span", { class: "muted" }, "can't be changed here")),
  ])));
}

function renderUsage(u: UsageView): void {
  const box = $("usage-body");
  box.replaceChildren();
  say($("usage-lead"), `Since ${when(u.since)}, from the app's own reports: scans, comparisons, failures, files scanned and how long scans took.`);
  const head: (string | [string, "num"])[] = [["Scans", "num"], ["Compares", "num"], ["Failed", "num"], ["Files", "num"], ["Total time", "num"]];
  const nums = (r: UsageDay | UsagePerson) => [td(n(r.scans), true), td(n(r.compares), true), td(n(r.failed), true), td(n(r.files), true), td(`${n(Math.round(r.ms / 1000))} s`, true)];
  box.append(el("h3", {}, "By person"));
  box.append(u.byPerson.length ? table(["Email", ...head, "Last"], u.byPerson.map((r) => [td(r.email), ...nums(r), td(when(r.last))])) : empty("Nothing reported."));
  box.append(el("h3", {}, "By day (UTC)"));
  box.append(u.byDay.length ? table(["Day", ...head], u.byDay.map((r) => [td(r.day), ...nums(r)])) : empty("Nothing reported."));
}

function numbered<T>(title: string, x: Numbered<T>, render: (rows: T) => Node): Node[] {
  const head = el("h3", {}, title);
  const sub = el("p", { class: "note" }, period(x.period));
  if (x.state !== "ok") return [head, sub, el("p", { class: "app-empty" }, `Unavailable (${x.reason}).`)];
  return [head, sub, render(x.rows)];
}

function renderCloudflare(c: CloudflareView): void {
  const box = $("cloudflare-body");
  box.replaceChildren(el("p", { class: "note" }, `Read ${when(c.readAt)}.`));
  box.append(...numbered("Site requests and compute (Pages Functions)", c.pages, (rows) => rows.length
    ? table(["Day (UTC)", ["Requests", "num"], ["Errors", "num"], ["Subrequests", "num"], ["CPU per request, median", "num"], ["CPU, 99th percentile", "num"], ["Wall time, total", "num"]],
      rows.map((r) => [td(r.date), td(n(r.requests), true), td(n(r.errors), true), td(n(r.subrequests), true), td(ms(r.cpuP50Us), true), td(ms(r.cpuP99Us), true), td(ms(r.wallTimeUs), true)]))
    : empty("No requests in this period.")));
  box.append(...numbered("The hourly Worker", c.worker, (rows) => rows.length
    ? table(["Day (UTC)", ["Runs", "num"], ["Errors", "num"], ["CPU time", "num"]], rows.map((r) => [td(r.date), td(n(r.requests), true), td(n(r.errors), true), td(ms(r.cpuTimeUs), true)]))
    : empty("No runs in this period.")));
  box.append(...numbered("Access sign-ins to UnderGit", c.signIns, (rows) => rows.length
    ? table(["Day (UTC)", ["Let in", "num"], ["Refused", "num"]], rows.map((r) => [td(r.date), td(n(r.allowed), true), td(n(r.refused), true)]))
    : empty("No sign-ins in this period.")));
  box.append(...numbered("Access audit log for UnderGit", c.log, (rows) => rows.length
    ? table(["When", "Email", "Outcome"], rows.map((r) => [td(when(r.at)), td(r.email || "—"), cell(r.allowed ? badge("let in", "ok") : badge("refused", "warn"))]))
    : empty("No entries in this period.")));
}

async function section<T>(id: string, path: string, render: (v: T) => void): Promise<void> {
  try {
    render(await getJson<T>(path));
  } catch {
    $(id).replaceChildren(empty("Couldn't be loaded. Reload the page to try again."));
  }
}

async function load(): Promise<void> {
  await section<PeopleView>("people-body", "/api/admin/people", (v) => {
    people = v;
    renderPeople(v);
  });
  await Promise.all([
    section<{ requests: RequestRow[] }>("requests-body", "/api/admin/requests", (v) => renderRequests(v.requests)),
    section<UsageView>("usage-body", "/api/admin/usage", renderUsage),
  ]);
}

function markTheme(): void {
  const t = document.documentElement.getAttribute("data-theme") ?? "system";
  for (const b of document.querySelectorAll(".top-bar [data-theme-choice]")) b.setAttribute("aria-pressed", String(b.getAttribute("data-theme-choice") === t));
}

for (const b of document.querySelectorAll<HTMLElement>(".top-bar [data-theme-choice]"))
  b.addEventListener("click", () => {
    (window as Window & { gvTheme?: { set(c: string): void } }).gvTheme?.set(b.getAttribute("data-theme-choice") ?? "system");
    markTheme();
  });
markTheme();

$("add").addEventListener("click", () => {
  const email = canonicalEmail($<HTMLInputElement>("add-email").value);
  if (!email) return say($("message"), "Give an email address.");
  if (!validEmail(email)) return say($("message"), REFUSED.invalid!);
  void act(() => write("/api/admin/people/add", { email, version: versionOf(email) }), `Approved ${email}.`).then(() => {
    $<HTMLInputElement>("add-email").value = "";
  });
});
$("rewrite").addEventListener("click", () => void act(() => write("/api/admin/sign-in-list/rewrite", {}), "Rewrote the sign-in list from UnderGit's list."));

void load();
void section<CloudflareView>("cloudflare-body", "/api/admin/cloudflare", renderCloudflare);
