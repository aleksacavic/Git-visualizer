// A fake GitHub REST API for tests (docs/architecture.md §10): it serves a local git repository's real objects in the
// shapes GitHub's API uses (the repository, a ref resolved to a commit id, pages of commits, trees recursive or not,
// blobs in base64 wrapped at 60 characters), with GitHub's rate headers. Names are decoded from git's bytes as UTF-8
// with replacement characters, as JSON must carry them. Tests can truncate listings, tamper with answers and inject
// failures. Every request is logged (address, Authorization, redirect and credentials modes); a request anywhere but
// https://api.github.com is refused as a browser's CSP would refuse it.
import { git } from "../../src/node/git.ts";

export type FakeRequest = { url: string; path: string; query: URLSearchParams; auth: string | null; accept: string | null; redirect: string | undefined; credentials: string | undefined };

export type FakeOptions = {
  owner?: string;
  name?: string;
  id?: number;
  defaultBranch?: string;
  /** Recursive listings with more entries than this are cut there and marked truncated. */
  truncateOver?: number;
  /** Non-recursive listings with more entries than this are cut too. */
  truncateFlatOver?: number;
  /** The hour's allowance: requests count it down, and at 0 GitHub refuses with 403. */
  remaining?: number;
  /** Answers a request before the fake does (failures, throttling); undefined lets the fake answer. */
  intercept?: (req: FakeRequest, n: number) => Response | Promise<Response | undefined> | undefined;
  /** Changes an answer's JSON before it is sent (tampering). */
  tamper?: (req: FakeRequest, body: any) => any;
};

const DECODE = new TextDecoder("utf-8"); // GitHub's JSON: invalid bytes become U+FFFD

export class FakeGitHub {
  readonly requests: FakeRequest[] = [];
  readonly refused: string[] = [];
  remaining: number;
  readonly reset = 1_900_000_000;
  readonly owner: string;
  readonly name: string;
  readonly #dir: string;
  readonly #o: FakeOptions;

  constructor(dir: string, o: FakeOptions = {}) {
    this.#dir = dir;
    this.#o = o;
    this.owner = o.owner ?? "owner";
    this.name = o.name ?? "repo";
    this.remaining = o.remaining ?? 5000;
  }

  /** Requests by kind: "repo", "ref", "commits", "tree", "blob". */
  count(kind: string): number {
    return this.requests.filter((r) => kindOf(r.path) === kind).length;
  }

  readonly fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(url);
    if (u.origin !== "https://api.github.com") {
      this.refused.push(url);
      throw new TypeError("Failed to fetch"); // what a browser's CSP gives
    }
    const h = new Headers(init.headers);
    const req: FakeRequest = { url, path: u.pathname, query: u.searchParams, auth: h.get("authorization"), accept: h.get("accept"), redirect: init.redirect, credentials: init.credentials };
    this.requests.push(req);
    const pre = await this.#o.intercept?.(req, this.requests.length);
    if (pre) return pre;
    if (this.remaining <= 0) return this.json(403, { message: "API rate limit exceeded for 203.0.113.1." });
    this.remaining--;
    try {
      return this.route(req);
    } catch {
      return this.json(404, { message: "Not Found" });
    }
  };

  /** A JSON answer with GitHub's rate headers. */
  json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...this.rateHeaders(), ...extra } });
  }

  rateHeaders(): Record<string, string> {
    return { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": String(Math.max(0, this.remaining)), "x-ratelimit-reset": String(this.reset), "x-ratelimit-resource": "core" };
  }

  private route(req: FakeRequest): Response {
    const base = `/repos/${this.owner}/${this.name}`;
    if (!req.path.startsWith(base)) return this.json(404, { message: "Not Found" });
    const rest = req.path.slice(base.length);
    const send = (body: unknown) => this.json(200, this.#o.tamper ? this.#o.tamper(req, body) : body);
    if (rest === "") return send({ id: this.#o.id ?? 4242, name: this.name, full_name: `${this.owner}/${this.name}`, private: false, default_branch: this.#o.defaultBranch ?? "main" });
    if (rest.startsWith("/commits/") && req.accept === "application/vnd.github.sha") {
      const ref = decodeURIComponent(rest.slice("/commits/".length));
      let sha: string;
      try {
        sha = this.git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).toString("utf8").trim();
      } catch {
        return this.json(422, { message: `No commit found for SHA: ${ref}` });
      }
      return new Response(sha, { status: 200, headers: { "content-type": "application/vnd.github.sha; charset=utf-8", ...this.rateHeaders() } });
    }
    if (rest === "/commits") {
      const sha = req.query.get("sha") ?? "HEAD";
      const per = Number(req.query.get("per_page") ?? 30);
      const page = Number(req.query.get("page") ?? 1);
      const lines = this.git(["log", "-z", "--format=%H %T %P%x1f%an%x1f%aI%x1f%B", sha]).toString("utf8").split("\0").filter(Boolean);
      const rows = lines.slice((page - 1) * per, page * per).map((l) => {
        const [ids = "", name, date, message = ""] = l.split("\x1f");
        const [h, t, ...ps] = ids.split(" ").filter(Boolean);
        const author = { name, email: "someone@example.com", date };
        return { sha: h, commit: { message: message.trimEnd(), author, committer: author, tree: { sha: t, url: "x" } }, parents: ps.map((p) => ({ sha: p, url: "x" })), url: "x" };
      });
      return send(rows);
    }
    const tree = /^\/git\/trees\/([0-9a-f]{40})$/.exec(rest);
    if (tree) {
      const recursive = req.query.get("recursive") === "1";
      const out = this.git(["ls-tree", "-z", "-l", ...(recursive ? ["-r", "-t"] : []), tree[1]!]);
      const entries = records(out).map((rec) => {
        const tab = rec.indexOf(9);
        const [mode = "", type = "", sha = "", size = ""] = rec.subarray(0, tab).toString("utf8").split(/ +/);
        const path = DECODE.decode(rec.subarray(tab + 1));
        return { path, mode, type, sha, ...(type === "blob" ? { size: Number(size) } : {}), url: "x" };
      });
      const cut = recursive ? this.#o.truncateOver : this.#o.truncateFlatOver;
      const truncated = cut !== undefined && entries.length > cut;
      return send({ sha: tree[1], url: "x", tree: truncated ? entries.slice(0, cut) : entries, truncated });
    }
    const blob = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(rest);
    if (blob) {
      const bytes = this.git(["cat-file", "blob", blob[1]!]);
      const b64 = bytes.toString("base64").replace(/.{60}/g, "$&\n");
      return send({ sha: blob[1], node_id: "x", size: bytes.length, url: "x", content: b64 + (b64.endsWith("\n") || b64 === "" ? "" : "\n"), encoding: "base64" });
    }
    return this.json(404, { message: "Not Found" });
  }

  private git(args: string[]): Buffer {
    return git(this.#dir, args);
  }
}

export function kindOf(path: string): string {
  if (/\/git\/trees\//.test(path)) return "tree";
  if (/\/git\/blobs\//.test(path)) return "blob";
  if (/\/commits\/./.test(path)) return "ref";
  if (/\/commits$/.test(path)) return "commits";
  return "repo";
}

function records(out: Buffer): Buffer[] {
  const recs: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i] === 0) {
      if (i > start) recs.push(out.subarray(start, i));
      start = i + 1;
    }
  }
  return recs;
}
