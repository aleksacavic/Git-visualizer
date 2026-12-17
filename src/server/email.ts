// The one email rule (docs/architecture.md §9; audit P6-5), shared by the Functions, the hourly Worker, the app and the
// owner portal, so a request the form accepts is never refused at approval. Platform-free.

/** Emails in one canonical form everywhere (§9): trimmed and lower-cased. */
export const canonicalEmail = (email: string): string => email.trim().toLowerCase();

/** One address, in canonical form: a local part without spaces, quotes or separators, and a dotted domain. */
const EMAIL = /^[^\s@<>"'`,;:\\()[\]]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/;

/** Whether a canonical email is one UnderGit accepts (at most 254 characters). */
export const validEmail = (email: string): boolean => email.length <= 254 && EMAIL.test(email);

/** The SHA-256 (hex) of an email's canonical form: how D1 records who the owner is, without the email itself. */
export async function emailHash(email: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalEmail(email)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
