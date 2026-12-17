// A stand-in for Cloudflare Access in the server's tests (docs/architecture.md §10 "Functions"): RSA signing keys made
// here, the team's JWKS served by a mocked fetch, and tokens signed as Access signs them (RS256, `kid`, `iss`, `aud`,
// `exp`, `iat`, `email`). Each claim and the header can be changed to build the refusals.
import { webcrypto, type webcrypto as W } from "node:crypto";

type JsonWebKey = W.JsonWebKey;
type CryptoKeyPair = W.CryptoKeyPair;

export const TEAM = "example-team";
export const AUD = "aud-undergit-0123456789abcdef";
export const ISSUER = `https://${TEAM}.cloudflareaccess.com`;
export const CERTS = `${ISSUER}/cdn-cgi/access/certs`;

const b64u = (b: Uint8Array | string) => Buffer.from(b).toString("base64url");

export type Key = { kid: string; privateKey: CryptoKey; jwk: JsonWebKey };

export async function makeKey(kid: string): Promise<Key> {
  const pair = (await webcrypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await webcrypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  return { kid, privateKey: pair.privateKey, jwk };
}

export type Claims = Record<string, unknown>;

/** Access's claims for `email`, valid for an hour from `now` (seconds). */
export const claimsFor = (email: string, now: number): Claims => ({ aud: [AUD], email, exp: now + 3600, iat: now, nbf: now, iss: ISSUER, type: "app", sub: "user-id" });

export async function sign(key: Key, claims: Claims, header: Record<string, unknown> = {}): Promise<string> {
  const h = b64u(JSON.stringify({ alg: "RS256", kid: key.kid, typ: "JWT", ...header }));
  const c = b64u(JSON.stringify(claims));
  const sig = new Uint8Array(await webcrypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, new TextEncoder().encode(`${h}.${c}`)));
  return `${h}.${c}.${b64u(sig)}`;
}

/** The team's published keys, as a fetch that answers only the certs address; every call is counted. */
export class FakeJwks {
  keys: Key[];
  calls = 0;
  failing = false;
  /** Holds the answer to a call (numbered from 1) until the promise settles; the keys are those published when it was asked (Codex review 4, round 2). */
  hold: ((call: number) => Promise<void>) | null = null;

  constructor(keys: Key[]) {
    this.keys = keys;
  }

  readonly fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url !== CERTS) throw new Error(`unexpected fetch ${url}`);
    const n = ++this.calls;
    const failing = this.failing;
    const body = { keys: this.keys.map((k) => ({ ...k.jwk, kid: k.kid, alg: "RS256", use: "sig" })) };
    await this.hold?.(n);
    if (failing) return new Response("no", { status: 500 });
    return Response.json(body);
  }) as typeof fetch;
}
