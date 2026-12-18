// A stand-in for the part of Cloudflare's API the server uses (docs/architecture.md §9, §10 "Functions": "Access and
// Cloudflare APIs mocked"): the one "UnderGit members" policy (read and PUT whole), the account's Access users (who
// holds a seat), the GraphQL analytics and the Access audit log. Any other address is refused and recorded, so a test
// can check that no other policy or application is ever touched. Users are sent exactly as stored (a missing Gateway
// flag stays missing), `usersAnswer` can change a page's raw answer, and `beforeRead` can hold a read (Codex CR-1, CR-2).
// Offline.

export const ACCOUNT = "0123456789abcdef0123456789abcdef";
export const APP = "aaaaaaaa-1111-2222-3333-444444444444";
export const POLICY = "bbbbbbbb-1111-2222-3333-444444444444";
export const PAGES_SCRIPT = "pages-worker--undergit-test-production";

export type Part = "policy-read" | "policy-write" | "policies" | "users" | "graphql" | "log";

export class FakeCloudflare {
  /** The policy's include list as Access holds it now. */
  list: string[];
  /** Entries in the policy that aren't one email (a group, everyone). */
  foreign: unknown[] = [];
  /** Policies on the UnderGit application besides "UnderGit members" (added by hand in the dashboard). */
  otherPolicies: { id: string; name: string }[] = [];
  /** The account's Access users: who has signed in to any of its applications, and whether they hold a seat. */
  /** The account's Access users exactly as the API sends them: a missing `gateway_seat` stays missing (Codex CR-2). */
  users: { email: string; access_seat: boolean; gateway_seat?: boolean }[] = [];
  /** Changes the raw answer of one page of users before it is sent: a field dropped, the paging details missing or wrong (Codex CR-2). */
  usersAnswer: ((body: Record<string, unknown>, page: number) => unknown) | null = null;
  /** Runs before a read is answered, and is awaited: a test can make a change elsewhere while the server waits (Codex CR-1). */
  beforeRead: ((part: Part) => Promise<void>) | null = null;
  readonly failing = new Set<Part>();
  /** Every list written, in order. */
  readonly writes: string[][] = [];
  /** Every address asked for that isn't one of the above. */
  readonly refused: string[] = [];
  readonly tokens = new Set<string>();
  /** Runs after a write has landed, before the PUT answers (an older write landing late can be simulated here). */
  afterWrite: ((n: number) => void) | null = null;
  graphqlRows: { pages: unknown[]; worker: unknown[]; signIns: unknown[] } = { pages: [], worker: [], signIns: [] };
  graphqlErrors = false;
  log: unknown[] = [];

  constructor(list: string[]) {
    this.list = list;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    this.tokens.add(auth);
    const ok = (result: unknown, extra: Record<string, unknown> = {}) => Response.json({ success: true, errors: [], messages: [], result, ...extra });
    const fail = (status: number) => Response.json({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }, { status });
    const base = `/client/v4/accounts/${ACCOUNT}`;
    if (url.origin !== "https://api.cloudflare.com") return this.refuse(`${method} ${url.href}`);
    if (url.pathname === `${base}/access/apps/${APP}/policies/${POLICY}`) {
      if (method === "GET") {
        await this.beforeRead?.("policy-read");
        if (this.failing.has("policy-read")) return fail(500);
        return ok({ id: POLICY, name: "UnderGit members", decision: "allow", include: [...this.list.map((email) => ({ email: { email } })), ...this.foreign], exclude: [], require: [] });
      }
      if (method === "PUT") {
        if (this.failing.has("policy-write")) return fail(500);
        const body = JSON.parse(String(init?.body)) as { name: string; decision: string; include: { email: { email: string } }[]; exclude: unknown[]; require: unknown[] };
        if (body.name !== "UnderGit members" || body.decision !== "allow" || body.exclude.length || body.require.length) throw new Error("an unexpected policy body");
        this.list = body.include.map((i) => i.email.email);
        this.foreign = [];
        this.writes.push([...this.list]);
        this.afterWrite?.(this.writes.length);
        return ok({ id: POLICY });
      }
    }
    if (method === "GET" && url.pathname === `${base}/access/apps/${APP}/policies`) {
      await this.beforeRead?.("policies");
      if (this.failing.has("policies")) return fail(500);
      const all = [{ id: POLICY, name: "UnderGit members", decision: "allow" }, ...this.otherPolicies.map((p) => ({ ...p, decision: "allow" }))];
      return ok(all, { result_info: { page: 1, per_page: 50, count: all.length, total_count: all.length, total_pages: 1 } });
    }
    if (method === "GET" && url.pathname === `${base}/access/users`) {
      await this.beforeRead?.("users");
      if (this.failing.has("users")) return fail(403);
      const page = Number(url.searchParams.get("page") ?? "1");
      const per = Number(url.searchParams.get("per_page") ?? "25");
      // Each user's id is the user's own, the same on every page and distinct across the account (Codex review 4, round 2).
      const slice = this.users.slice((page - 1) * per, page * per).map((u, i) => ({ id: `user-${(page - 1) * per + i}`, ...u }));
      const body = { success: true, errors: [], messages: [], result: slice, result_info: { page, per_page: per, count: slice.length, total_count: this.users.length, total_pages: Math.max(1, Math.ceil(this.users.length / per)) } };
      return Response.json(this.usersAnswer ? this.usersAnswer(body, page) : body);
    }
    if (method === "GET" && url.pathname === `${base}/access/logs/access_requests`) {
      if (this.failing.has("log")) return fail(403);
      return ok(this.log);
    }
    if (method === "POST" && url.pathname === "/client/v4/graphql") {
      if (this.failing.has("graphql")) return fail(403);
      const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, string> };
      if (variables.a !== ACCOUNT) return this.refuse("graphql for another account");
      if (this.graphqlErrors) return Response.json({ data: null, errors: [{ message: "not authorized" }] });
      const rows = query.includes("pagesFunctionsInvocationsAdaptiveGroups") ? this.graphqlRows.pages : query.includes("workersInvocationsAdaptive") ? this.graphqlRows.worker : this.graphqlRows.signIns;
      return Response.json({ data: { viewer: { accounts: [{ rows }] } }, errors: null });
    }
    return this.refuse(`${method} ${url.pathname}`);
  };

  private refuse(what: string): Response {
    this.refused.push(what);
    return Response.json({ success: false, errors: [{ code: 7003, message: "No route" }] }, { status: 404 });
  }

  /** Users who hold a seat through Gateway / WARP only (a device enrolled), never through Access (audit P6-3). */
  gatewaySeat(...emails: string[]): void {
    for (const email of emails) this.users.push({ email, access_seat: false, gateway_seat: true });
  }

  /** Users who hold a seat. */
  seat(...emails: string[]): void {
    for (const email of emails) this.users.push({ email, access_seat: true, gateway_seat: false });
  }
}
