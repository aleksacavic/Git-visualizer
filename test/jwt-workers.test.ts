// The Workers runtime's fetch accepts only redirect "follow" or "manual"; "error" throws. The owner's sign-in on the
// deployed site was refused although Access let them in (2026-12-17). The key fetch must work under that rule.
import { describe, expect, it } from "vitest";
import { AccessKeys } from "../src/server/jwt.ts";
import { CERTS, TEAM, makeKey } from "./helpers/fake-access.ts";

describe("the Access key fetch on the Workers runtime", () => {
  it("uses only a redirect mode Workers accepts, and refuses a redirect answer", async () => {
    const key = await makeKey("k1");
    const seen: (string | undefined)[] = [];
    let answer = () => new Response(JSON.stringify({ keys: [{ ...key.jwk, kid: "k1", alg: "RS256" }] }), { status: 200 });
    const workersFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push(init?.redirect);
      if (init?.redirect !== undefined && init.redirect !== "follow" && init.redirect !== "manual") throw new TypeError(`Invalid redirect value, must be one of "follow" or "manual" ("${init.redirect}" is not supported).`);
      expect(String(input)).toBe(CERTS);
      return answer();
    }) as typeof fetch;
    let now = 1_000_000;
    const keys = new AccessKeys(TEAM, workersFetch, () => now);
    expect(await keys.key("k1")).not.toBeNull();
    expect(seen).toEqual(["manual"]);
    // A redirect is not followed: refused.
    const again = new AccessKeys(TEAM, workersFetch, () => now);
    answer = () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example/certs" } });
    await expect(again.key("k1")).rejects.toThrow();
    now += 1;
  });
});
