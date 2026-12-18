// UnderGit's own endpoints, as the app calls them (docs/architecture.md §9): `GET /api/me` ({ email, owner }) and
// `POST /api/usage` (closed values only, usage.ts). Same origin, the Access cookie sent by the browser, nothing cached.
// A `403 {"error":"not_approved"}` from either means the person's access was removed: the app stops (NotApproved).
import { canonicalEmail } from "../../../server/email.ts";
import { usageBody, type Usage } from "../usage.ts";

export class NotApproved extends Error {
  constructor() {
    super("Your access was removed.");
    this.name = "NotApproved";
  }
}

export type Me = { email: string; owner: boolean };

const ANSWER_MAX = 4096;

async function bounded(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (text.length > ANSWER_MAX) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function refusedIfRemoved(res: Response): Promise<unknown> {
  const body = await bounded(res);
  if (res.status === 403 && body !== null && typeof body === "object" && (body as { error?: unknown }).error === "not_approved") throw new NotApproved();
  return body;
}

/** Who is signed in. Throws NotApproved, or an Error when the answer can't be used. */
export async function getMe(): Promise<Me> {
  const res = await fetch("/api/me", { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
  const body = await refusedIfRemoved(res);
  if (!res.ok || body === null || typeof body !== "object") throw new Error("me");
  const { email, owner } = body as { email?: unknown; owner?: unknown };
  if (typeof email !== "string" || !email.includes("@") || email.length > 320) throw new Error("me");
  return { email: canonicalEmail(email), owner: owner === true };
}

/** Sends a usage report. Throws NotApproved; any other failure is ignored (the counts are for insight only). */
export async function postUsage(u: Usage): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/usage", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: usageBody(u) });
  } catch {
    return;
  }
  await refusedIfRemoved(res);
}
