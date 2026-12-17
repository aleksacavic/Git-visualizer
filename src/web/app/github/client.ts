// Every request a scan makes to GitHub goes through here (docs/architecture.md §5, AR-8): only to
// https://api.github.com, never following a redirect, with the token (when there is one) only in the Authorization
// header and nowhere else. It counts requests and bytes against the scan's limits, reads bodies as streams so a limit
// stops them before they are kept, tracks GitHub's rate headers, retries within bounds, and classifies failures. It
// paces requests: at most `perSecond` start in any one second (GitHub's secondary limit, docs/architecture.md §24.7).
// The time limit counts only while the scan is running: a comparison opens both commits first, and each side's clock
// is paused while the other side works. `fetch` and the clock are given, so tests can serve a fake GitHub.
import { decodeText } from "../../../core/text.ts";
import { GitHubError, limitError } from "./errors.ts";
import type { Limits } from "./limits.ts";

export const API = "https://api.github.com";

/** The part of `fetch` a scan uses. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Time, given so tests needn't wait: `now` in milliseconds, `sleep` ending early (with "stopped") on Stop. */
export type Clock = { now: () => number; sleep: (ms: number, signal?: AbortSignal) => Promise<void> };

export const REAL_CLOCK: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(stopped());
      const t = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        reject(stopped());
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    }),
};

/** GitHub's rate headers, as last seen. */
export type Rate = { limit: number | null; remaining: number | null; resetAt: number | null };

const ERROR_READ = 4096; // at most this much of an error's body is read, to classify it
const NETWORK_RETRIES = 2;
const SECONDARY_RETRIES = 2;
const AMBIGUOUS_RETRIES = 1;
const SECONDARY_WAIT_MS = 60_000; // GitHub's documented minimum when it gives no Retry-After

const stopped = () => new GitHubError("stopped", "The scan was stopped.");

export type ClientOptions = { fetch: FetchLike; token: string | null; limits: Limits; clock: Clock; signal?: AbortSignal | undefined };

export class Client {
  readonly limits: Limits;
  readonly anonymous: boolean;
  requests = 0;
  bytes = 0;
  rate: Rate = { limit: null, remaining: null, resetAt: null };
  readonly #fetch: FetchLike;
  readonly #token: string | null;
  readonly #clock: Clock;
  readonly #signal: AbortSignal | undefined;
  #deadline: number;
  #pausedAt: number | null = null;
  /** When the requests of the last second started, oldest first (pacing). */
  readonly #starts: number[] = [];

  constructor(o: ClientOptions) {
    this.#fetch = o.fetch;
    this.#token = o.token && o.token.length ? o.token : null;
    this.#clock = o.clock;
    this.#signal = o.signal;
    this.limits = o.limits;
    this.anonymous = this.#token === null;
    this.#deadline = o.clock.now() + o.limits.timeMs;
  }

  /** The requests this scan may still make: the anonymous allowance without a token, else the request limit. */
  get cap(): number {
    return this.anonymous ? this.limits.anonymousRequests : this.limits.requests;
  }

  /** Stops counting the time limit (a comparison's other side is working). */
  pause(): void {
    this.#pausedAt ??= this.#clock.now();
  }

  /** Counts the time limit again, from where it stopped. */
  resume(): void {
    if (this.#pausedAt === null) return;
    this.#deadline += this.#clock.now() - this.#pausedAt;
    this.#pausedAt = null;
  }

  /** Stops if the visitor pressed Stop, or the time limit has passed. */
  check(): void {
    if (this.#signal?.aborted) throw stopped();
    if (this.#clock.now() > this.#deadline) throw limitError("time", "The scan took longer than its time limit.");
  }

  /**
   * Before the files and before each request: the scan stops, before asking, if the requests it still needs wouldn't
   * fit its own cap, or if they and `later` (what a comparison's other commit still needs) wouldn't fit what GitHub
   * said is left of the hour's allowance (AR-8). The cap is this scan's own; the hour's allowance is the token's,
   * shared by both commits of a comparison, and without a token GitHub's 60 an hour are shared too.
   */
  ensureAllowance(needed: number, later = 0): void {
    if (this.anonymous && this.requests + needed + later > this.cap)
      throw new GitHubError("token-needed", `Without a token, GitHub allows only a few requests an hour; this ${later ? "comparison" : "scan"} needs about ${this.requests + needed + later}. Add a token to scan it.`);
    if (!this.anonymous && this.requests + needed > this.cap)
      throw limitError("requests", `This scan would need more than ${this.limits.requests} requests to GitHub. Leave out some folders to fetch fewer files.`);
    if (this.rate.remaining !== null && this.rate.remaining < needed + later)
      throw new GitHubError("rate-limit", later
        ? `GitHub's allowance left this hour (${this.rate.remaining} requests) doesn't cover the ${needed + later} this comparison needs for both commits. Leave out some folders to fetch fewer files, or try again later.`
        : `GitHub's allowance left this hour (${this.rate.remaining} requests) doesn't cover the ${needed} this scan still needs. Leave out some folders to fetch fewer files, or try again later.`, { resetAt: this.resetIso() });
  }

  /** Waits, if need be, so that at most `perSecond` requests start in any one second. */
  private async pace(): Promise<void> {
    for (;;) {
      const now = this.#clock.now();
      while (this.#starts.length && this.#starts[0]! <= now - 1000) this.#starts.shift();
      if (this.#starts.length < this.limits.perSecond) {
        this.#starts.push(now);
        return;
      }
      const ms = this.#starts[0]! + 1000 - now;
      if (now + ms > this.#deadline) throw limitError("time", "The scan took longer than its time limit.");
      await this.#clock.sleep(ms, this.#signal);
    }
  }

  async json(path: string, maxBytes: number): Promise<unknown> {
    const body = await this.get(path, "application/vnd.github+json", maxBytes);
    try {
      return JSON.parse(decodeText(body));
    } catch {
      throw new GitHubError("unexpected", "GitHub sent an answer that isn't valid JSON.");
    }
  }

  async text(path: string, accept: string, maxBytes: number): Promise<string> {
    return decodeText(await this.get(path, accept, maxBytes));
  }

  /** One GET to the API, with its retries. `path` starts with "/" and is already encoded. */
  async get(path: string, accept: string, maxBytes: number): Promise<Uint8Array> {
    const url = API + path;
    if (!path.startsWith("/") || new URL(url).origin !== API) throw new GitHubError("input", "UnderGit only asks GitHub's API.");
    const headers: Record<string, string> = { Accept: accept };
    if (this.#token) headers["Authorization"] = `Bearer ${this.#token}`;
    let network = 0;
    let secondary = 0;
    let ambiguous = 0;
    for (;;) {
      this.check();
      if (this.requests >= this.cap) this.ensureAllowance(1);
      await this.pace();
      this.check();
      this.requests++;
      let res: Response;
      try {
        res = await this.#fetch(url, { method: "GET", headers, redirect: "manual", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: this.#signal ?? null });
      } catch {
        if (this.#signal?.aborted) throw stopped();
        if (network++ >= NETWORK_RETRIES) throw new GitHubError("network", "GitHub couldn't be reached.");
        await this.wait(1000 * network, "network");
        continue;
      }
      this.readRate(res.headers);
      if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
        await res.body?.cancel().catch(() => undefined);
        throw new GitHubError("redirect", "GitHub answered with a redirect (a moved or renamed repository?), which UnderGit doesn't follow. Use the repository's current name.");
      }
      if (res.ok) {
        try {
          return await this.read(res, maxBytes, false);
        } catch (e) {
          if (!(e instanceof GitHubError) || e.kind !== "network" || network++ >= NETWORK_RETRIES) throw e;
          await this.wait(1000 * network, "network");
          continue;
        }
      }
      const message = decodeText(await this.read(res, ERROR_READ, true)).toLowerCase();
      const status = res.status;
      const retryAfter = seconds(res.headers.get("retry-after"));
      const throttled = /secondary rate limit|abuse/.test(message);
      const usedUp = this.rate.remaining === 0 || /api rate limit exceeded/.test(message);
      if ((status === 403 || status === 429) && usedUp && !throttled)
        throw new GitHubError("rate-limit", "GitHub's hourly allowance of requests is used up.", { resetAt: this.resetIso() });
      if (status === 429 || (status === 403 && (retryAfter !== null || throttled))) {
        if (secondary++ >= SECONDARY_RETRIES) throw new GitHubError("secondary-limit", "GitHub is throttling requests; try again in a few minutes.");
        await this.wait(retryAfter !== null ? retryAfter * 1000 : SECONDARY_WAIT_MS, "secondary-limit");
        continue;
      }
      if (status === 401) throw new GitHubError("permission", "GitHub refused the token (it may be wrong or expired).");
      if ((status === 403 || status === 404) && /not accessible|access|permission|saml|sso|credential/.test(message))
        throw new GitHubError("permission", "The token doesn't give access to this repository.");
      if (status === 404 || status === 409 || status === 422)
        throw new GitHubError("not-found", this.anonymous
          ? "GitHub has no such repository or commit, or it is private: a private repository needs a token."
          : "GitHub has no such repository or commit, or the token can't see it.");
      if (ambiguous++ >= AMBIGUOUS_RETRIES) throw new GitHubError("github-error", `GitHub answered with an error (${status}).`);
      await this.wait(2000, "github-error");
    }
  }

  /** Waits before a retry, if the time limit allows it; otherwise fails with `kind`. */
  private async wait(ms: number, kind: "network" | "secondary-limit" | "github-error"): Promise<void> {
    if (this.#clock.now() + ms > this.#deadline) {
      if (kind === "secondary-limit") throw new GitHubError(kind, "GitHub is throttling requests, for longer than the scan can wait; try again in a few minutes.");
      throw limitError("time", "The scan took longer than its time limit.");
    }
    await this.#clock.sleep(ms, this.#signal);
  }

  private readRate(h: Headers): void {
    const limit = whole(h.get("x-ratelimit-limit"));
    const remaining = whole(h.get("x-ratelimit-remaining"));
    const reset = whole(h.get("x-ratelimit-reset"));
    if (limit !== null) this.rate.limit = limit;
    // Answers in flight together can arrive out of order: within one window, the lowest count seen is the truth.
    const sameWindow = reset !== null && reset === this.rate.resetAt && this.rate.remaining !== null;
    if (remaining !== null) this.rate.remaining = sameWindow ? Math.min(this.rate.remaining!, remaining) : remaining;
    if (reset !== null) this.rate.resetAt = reset;
  }

  private resetIso(): string | null {
    return this.rate.resetAt === null ? null : new Date(this.rate.resetAt * 1000).toISOString();
  }

  /**
   * The body, read as it arrives. Every chunk counts against the scan's network bytes; past `max` the read stops:
   * a failure, or for an error's body (`clip`) just the first `max` bytes.
   */
  private async read(res: Response, max: number, clip: boolean): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    if (reader) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          this.bytes += value.byteLength;
          if (this.bytes > this.limits.networkBytes) throw limitError("network-bytes", "The scan received more data from GitHub than its limit allows.");
          if (total + value.byteLength > max) {
            if (!clip) throw limitError("answer-size", "GitHub sent an answer larger than the scan allows for it.");
            chunks.push(value.subarray(0, max - total));
            total = max;
            break;
          }
          chunks.push(value);
          total += value.byteLength;
        }
      } catch (e) {
        if (this.#signal?.aborted) throw stopped();
        if (e instanceof GitHubError) throw e;
        throw new GitHubError("network", "The connection to GitHub broke during an answer.");
      } finally {
        reader.cancel().catch(() => undefined);
      }
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out;
  }
}

function whole(v: string | null): number | null {
  if (v === null || !/^\d{1,15}$/.test(v.trim())) return null;
  return Number(v.trim());
}

/** Retry-After as seconds (GitHub sends seconds; a date is read too). Null when absent or unreadable. */
function seconds(v: string | null): number | null {
  if (v === null) return null;
  const n = whole(v);
  if (n !== null) return n;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - Date.now()) / 1000));
}
