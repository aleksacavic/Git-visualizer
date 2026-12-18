// Every request a scan makes to GitHub goes through here (docs/architecture.md §5, AR-8): only to
// https://api.github.com, never following a redirect, with the token (when there is one) only in the Authorization
// header and nowhere else. It counts requests and bytes against the scan's limits, reads bodies as streams so a limit
// stops them before they are kept, tracks GitHub's rate headers, retries within bounds, and classifies failures. It
// paces requests: at most `perSecond` start in any one second (GitHub's secondary limit, docs/architecture.md §24.7).
// The pace and GitHub's hourly count are a job's, shared by both commits of a comparison (`Shared`, Codex BR-1, BR-2);
// every attempt, a retry included, is admitted against the caps just before it starts (BR-3), against what GitHub may
// really have left (`rate.ts`: only the counts GitHub reported, each charged for every request that may have reached
// GitHub after it, a lost answer's for good; a request waits rather than fails while an answer is still out; once an
// answer names a newer hour whose count isn't in, one probe at a time; Codex review 6 rounds 2 and 6 to 9, BR-3, BR-12,
// BR-52, BR-57, BR-64, BR-68, BR-69). A refusal is read from its own answer, never from what other answers said
// (BR-70), its reset too (BR-74). An error's answer keeps its request out until its body is classified, and a refusal
// for the hourly allowance closes admission before that request ends: nothing more is sent (BR-76, BR-77), not even a
// request admitted before it closed but not yet sent (BR-79). The time limit counts only while the scan is running: a
// comparison opens both commits first, and each side's clock is paused while the other side works; a request still out
// when it runs out is aborted, its body too (BR-4). `fetch` and the clock are given, so tests can serve a fake GitHub.
import { decodeText } from "../../../core/text.ts";
import { GitHubError, limitError } from "./errors.ts";
import type { Limits } from "./limits.ts";
import { admit, answered, begin, close, end, leftOf, newShared, observe, stale, whole, type Rate, type Shared } from "./rate.ts";

export { newShared, type Rate, type Shared };

export const API = "https://api.github.com";

/** The part of `fetch` a scan uses. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Time, given so tests needn't wait: `now` in milliseconds, `sleep` ending early (with "stopped") on Stop, and `alarm`
 * calling back after `ms` unless cancelled, which ends a request still out at the time limit. A clock without an
 * alarm (a test's) leaves requests in flight to the test.
 */
export type Clock = {
  now: () => number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  alarm?: (ms: number, call: () => void) => () => void;
};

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
  alarm: (ms, call) => {
    const t = setTimeout(call, ms);
    return () => clearTimeout(t);
  },
};

const ERROR_READ = 4096; // at most this much of an error's body is read, to classify it
const NETWORK_RETRIES = 2;
const SECONDARY_RETRIES = 2;
const AMBIGUOUS_RETRIES = 1;
const SECONDARY_WAIT_MS = 60_000; // GitHub's documented minimum when it gives no Retry-After

const stopped = () => new GitHubError("stopped", "The scan was stopped.");

export type ClientOptions = { fetch: FetchLike; token: string | null; limits: Limits; clock: Clock; signal?: AbortSignal | undefined; shared?: Shared | undefined };

export class Client {
  readonly limits: Limits;
  readonly anonymous: boolean;
  requests = 0;
  bytes = 0;
  readonly #fetch: FetchLike;
  readonly #token: string | null;
  readonly #clock: Clock;
  readonly #signal: AbortSignal | undefined;
  #deadline: number;
  #pausedAt: number | null = null;
  readonly #shared: Shared;
  /** Requests kept in hand for what comes after this scan (a comparison's other commit), on every attempt. */
  #later = 0;

  constructor(o: ClientOptions) {
    this.#fetch = o.fetch;
    this.#token = o.token && o.token.length ? o.token : null;
    this.#clock = o.clock;
    this.#signal = o.signal;
    this.limits = o.limits;
    this.anonymous = this.#token === null;
    this.#deadline = o.clock.now() + o.limits.timeMs;
    this.#shared = o.shared ?? newShared();
  }

  /** GitHub's rate headers as last seen by this job. */
  get rate(): Rate {
    return this.#shared.rate;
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
   * shared by both commits of a comparison, and without a token GitHub's 60 an hour are shared too. Once an answer
   * has named a newer hour whose count isn't in yet (`stale`), the old hour's counts say nothing of what it holds, so
   * they refuse nothing here: the admission's probe brings the newer hour's count (round 9).
   */
  ensureAllowance(needed: number, later = 0): void {
    const left = stale(this.#shared) ? null : leftOf(this.#shared); // the requests that ended without a count still counted (BR-3)
    if (this.anonymous && this.requests + needed + later > this.cap)
      throw new GitHubError("token-needed", `Without a token, GitHub allows only a few requests an hour; this ${later ? "comparison" : "scan"} needs about ${this.requests + needed + later}. Add a token to scan it.`);
    if (!this.anonymous && this.requests + needed > this.cap)
      throw limitError("requests", `This scan would need more than ${this.limits.requests} requests to GitHub. Leave out some folders to fetch fewer files.`);
    if (left !== null && left < needed + later)
      throw new GitHubError("rate-limit", later
        ? `GitHub's allowance left this hour (${left} requests) doesn't cover the ${needed + later} this comparison needs for both commits. Leave out some folders to fetch fewer files, or try again later.`
        : `GitHub's allowance left this hour (${left} requests) doesn't cover the ${needed} this scan still needs. Leave out some folders to fetch fewer files, or try again later.`, { resetAt: this.resetIso() });
  }

  /** From now on, every attempt keeps `later` requests in hand for what comes after this scan (a comparison's other commit). */
  keepInHand(later: number): void {
    this.#later = later;
  }

  /**
   * Starts a request, once the pace allows it and the caps do: at most `perSecond` started in any one second of the
   * job, this scan's own cap, and what GitHub may really have left of the hour (`rate.ts`) less what is kept in hand.
   * The admission and the count happen together, with no wait between them, so lanes in flight together (retries
   * included) can't all pass the last free request (BR-3). While an answer is still out (it may prove room, or name a
   * newer hour), it waits for one and looks again (BR-12, BR-57, BR-64); once a newer hour is named and its count isn't
   * in, one request at a time goes as the probe that brings it (round 9). Returns the request's number.
   */
  private async start(): Promise<number> {
    const s = this.#shared;
    for (;;) {
      this.check();
      const now = this.#clock.now();
      while (s.starts.length && s.starts[0]! <= now - 1000) s.starts.shift();
      if (s.starts.length >= this.limits.perSecond) {
        const ms = s.starts[0]! + 1000 - now;
        if (now + ms > this.#deadline) throw limitError("time", "The scan took longer than its time limit.");
        await this.#clock.sleep(ms, this.#signal);
        continue;
      }
      const may = admit(s, this.#later);
      if (may === "wait") {
        await answered(s, this.#signal); // Stop, and the time limit's alarm, end the requests out, so this ends too
        continue;
      }
      if (may === "no" && s.closed) // GitHub refused a request for the hourly allowance: nothing more is sent (BR-76, BR-77)
        throw new GitHubError("rate-limit", "GitHub's hourly allowance of requests is used up.", { resetAt: this.resetIso() });
      if (may === "no")
        throw new GitHubError("rate-limit", `GitHub's allowance left this hour (${leftOf(s)} requests) doesn't cover the requests this ${this.#later ? "comparison" : "scan"} still needs. Leave out some folders to fetch fewer files, or try again later.`, { resetAt: this.resetIso() });
      this.ensureAllowance(1, this.#later); // the scan's own cap, and without a token the anonymous one
      s.starts.push(now);
      this.requests++;
      return begin(s, may === "probe");
    }
  }

  /** An attempt's own signal: aborted by Stop, or by the time limit while the request is out (`late`). */
  private attempt(): { signal: AbortSignal; late: () => boolean; end: () => void } {
    const ctl = new AbortController();
    let late = false;
    const stop = () => ctl.abort();
    if (this.#signal?.aborted) ctl.abort();
    this.#signal?.addEventListener("abort", stop, { once: true });
    const cancel = this.#clock.alarm?.(Math.max(0, this.#deadline - this.#clock.now()), () => {
      late = !ctl.signal.aborted;
      ctl.abort();
    });
    return { signal: ctl.signal, late: () => late, end: () => {
      cancel?.();
      this.#signal?.removeEventListener("abort", stop);
    } };
  }

  /** The failure for an attempt that was aborted: the time limit, or Stop. */
  private ended(late: boolean): GitHubError {
    return late ? limitError("time", "The scan took longer than its time limit.") : stopped();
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
      const id = await this.start();
      // Admission may have closed while `start` returned (BR-79). Checked in the same turn as `fetch` is called, with no
      // await between them: if closed, the request was never sent, and the scan refuses it itself.
      if (this.#shared.closed) {
        end(this.#shared, id);
        this.requests--;
        throw new GitHubError("rate-limit", "GitHub's hourly allowance of requests is used up.", { resetAt: this.resetIso() });
      }
      const at = this.attempt();
      let ended = false;
      /** The request ends, its answer (if any) read first (`observe`); without one it stays charged (BR-3, BR-52). */
      const settle = () => {
        if (!ended) end(this.#shared, id);
        ended = true;
      };
      let res: Response;
      let message: string;
      /** An error's answer: the request stays out (a probe keeps its place) until its body is classified (BR-77). */
      let held = false;
      try {
        try {
          res = await this.#fetch(url, { method: "GET", headers, redirect: "manual", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: at.signal });
        } catch {
          settle();
          if (at.signal.aborted) throw this.ended(at.late());
          if (network++ >= NETWORK_RETRIES) throw new GitHubError("network", "GitHub couldn't be reached.");
          await this.wait(1000 * network, "network");
          continue;
        }
        observe(this.#shared, id, res.headers);
        if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
          settle();
          await res.body?.cancel().catch(() => undefined);
          throw new GitHubError("redirect", "GitHub answered with a redirect (a moved or renamed repository?), which UnderGit doesn't follow. Use the repository's current name.");
        }
        if (res.ok) {
          settle();
          try {
            return await this.read(res, maxBytes, false, at);
          } catch (e) {
            if (!(e instanceof GitHubError) || e.kind !== "network" || network++ >= NETWORK_RETRIES) throw e;
            await this.wait(1000 * network, "network");
            continue;
          }
        }
        held = true;
        message = decodeText(await this.read(res, ERROR_READ, true, at)).toLowerCase();
      } catch (e) {
        settle();
        throw e;
      } finally {
        if (!held) settle();
        at.end();
      }
      const status = res.status;
      // Classified from this answer alone: its own count, Retry-After and text (BR-70), never an earlier answer's.
      const retryAfter = seconds(res.headers.get("retry-after"));
      const throttled = /secondary rate limit|abuse/.test(message);
      const usedUp = whole(res.headers.get("x-ratelimit-remaining")) === 0 || /api rate limit exceeded/.test(message);
      const refused = (status === 403 || status === 429) && usedUp && !throttled;
      if (refused) close(this.#shared); // before the request ends: no one it wakes is admitted (BR-76, BR-77)
      settle();
      if (refused)
        throw new GitHubError("rate-limit", "GitHub's hourly allowance of requests is used up.", { resetAt: this.ownReset(res.headers) });
      if (status === 429 || (status === 403 && (retryAfter !== null || throttled))) {
        if (secondary++ >= SECONDARY_RETRIES) throw new GitHubError("secondary-limit", "GitHub is throttling requests; try again in a few minutes.");
        await this.wait(retryAfter !== null ? retryAfter * 1000 : SECONDARY_WAIT_MS, "secondary-limit");
        continue;
      }
      if (status === 401) throw new GitHubError("permission", "GitHub refused the token (it may be wrong or expired).");
      if (status === 403) // no sign of a rate limit in it: GitHub refuses access (BR-70)
        throw new GitHubError("permission", this.anonymous ? "GitHub refused access to this repository: a private repository needs a token." : "The token doesn't give access to this repository.");
      if (status === 404 && /not accessible|access|permission|saml|sso|credential/.test(message))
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

  /**
   * When a refusal's allowance comes back: its own reset, never another answer's (BR-74: a 403's body can be read after
   * a newer answer came in). None when it gives none, or when an answer has already named a later hour: the refused
   * hour is then over, and its wait no longer applies.
   */
  private ownReset(h: Headers): string | null {
    const own = whole(h.get("x-ratelimit-reset"));
    const seen = this.#shared.rate.resetAt;
    return own === null || (seen !== null && seen > own) ? null : new Date(own * 1000).toISOString();
  }

  private resetIso(): string | null {
    const rate = this.#shared.rate;
    return rate.resetAt === null ? null : new Date(rate.resetAt * 1000).toISOString();
  }

  /**
   * The body, read as it arrives. Every chunk counts against the scan's network bytes; past `max` the read stops:
   * a failure, or for an error's body (`clip`) just the first `max` bytes.
   */
  private async read(res: Response, max: number, clip: boolean, at: { signal: AbortSignal; late: () => boolean }): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    if (reader) {
      // A body that stops arriving ends when the attempt is aborted (Stop or the time limit), whatever the stream does.
      const aborted = new Promise<never>((_res, rej) => {
        if (at.signal.aborted) rej(new Error("aborted"));
        at.signal.addEventListener("abort", () => rej(new Error("aborted")), { once: true });
      });
      aborted.catch(() => undefined);
      try {
        for (;;) {
          const { done, value } = await Promise.race([reader.read(), aborted]);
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
        if (at.signal.aborted) throw this.ended(at.late());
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

/** Retry-After as seconds (GitHub sends seconds; a date is read too). Null when absent or unreadable. */
function seconds(v: string | null): number | null {
  if (v === null) return null;
  const n = whole(v);
  if (n !== null) return n;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - Date.now()) / 1000));
}
