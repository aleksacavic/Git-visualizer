// Phase 6 audit (docs/audits/phase-6.md): the findings that are checked in Node, one test per finding, written to fail
// before its fix. The ones that need Chromium are in the suites they belong to (P6-1, P6-10: viewer.test.ts; P6-12:
// site.test.ts and admin-page.test.ts); the portal's and the Worker's in admin.test.ts (P6-3, P6-11).
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadChromium } from "./helpers/chromium.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const BROWSER_SUITES = ["admin-page", "app-folders", "app-opening", "app-scan-lifecycle", "app-storage", "app", "browser", "core-worker", "github-worker", "site", "site-hero", "site-hero-access", "site-topbar", "viewer-isolation", "viewer"].map((n) => `test/${n}.test.ts`);

describe("P6-4: the browser suites fail without Chromium unless skipped on purpose, loudly", () => {
  const missing = () => {
    throw new Error("Cannot find module 'playwright'");
  };

  it("without Playwright, the suites run and fail with a reason", async () => {
    const warned: string[] = [];
    const c = loadChromium("the viewer", { require: missing, env: {}, warn: (m) => warned.push(m) });
    expect(c.skip).toBe(false);
    await expect(c.chromium.launch()).rejects.toThrow(/Chromium couldn't be loaded.*UNDERGIT_SKIP_BROWSER=1/s);
    expect(warned).toEqual([]);
  });

  it("with UNDERGIT_SKIP_BROWSER=1 they are skipped, with one loud line naming what", () => {
    const warned: string[] = [];
    const c = loadChromium("the viewer", { require: missing, env: { UNDERGIT_SKIP_BROWSER: "1" }, warn: (m) => warned.push(m) });
    expect(c.skip).toBe(true);
    expect(warned).toHaveLength(1);
    expect(warned[0]).toMatch(/^WARNING: UNDERGIT_SKIP_BROWSER=1: SKIPPED the browser tests of the viewer/);
  });

  it("with Playwright there, its Chromium is used", () => {
    const real = { launch: async () => ({}) };
    const c = loadChromium("x", { require: () => ({ chromium: real }), env: {}, warn: () => {} });
    expect(c).toEqual({ skip: false, chromium: real });
  });

  it("every browser suite uses the one helper, and none loads Playwright itself", () => {
    const using = readdirSync(join(ROOT, "test")).filter((f) => f.endsWith(".test.ts") && f !== "audit-phase-6.test.ts" && /\bchromium\b|"playwright"/.test(read(`test/${f}`))).map((f) => `test/${f}`).sort();
    expect(using).toEqual([...BROWSER_SUITES].sort());
    for (const f of BROWSER_SUITES) {
      const src = read(f);
      expect(src, f).not.toMatch(/"playwright"/);
      expect(src, f).not.toMatch(/skipIf\(!chromium\)/);
      expect(src, f).toMatch(/describe\.skipIf\(skipBrowser\(/);
    }
  });
});

describe("P6-5: one owner per rule", () => {
  it("one email rule: the request form, the portal and the app read emails the same way", async () => {
    const email = await import("../src/server/email.ts");
    for (const [raw, ok] of [["A@Example.COM", true], [" a@b.example ", true], ["a@b", false], ["a b@c.example", false], ["a@-.example", true], [`${"a".repeat(65)}@b.example`, false], [`a@${"b".repeat(250)}.example`, false]] as const) {
      const c = email.canonicalEmail(raw);
      expect(c).toBe(raw.trim().toLowerCase());
      expect(email.validEmail(c), raw).toBe(ok);
    }
    // No module keeps a rule of its own: the regex lives in one file, and lower-casing an email is canonicalEmail's.
    const own = ["src/server/api.ts", "src/server/membership.ts", "src/server/env.ts", "src/web/app/ui/api.ts", "src/web/admin/main.ts"];
    for (const f of own) {
      const src = read(f);
      expect(src, f).not.toMatch(/const EMAIL\s*=/);
      expect(src, f).not.toMatch(/email[^\n]*\.trim\(\)\.toLowerCase\(\)|\.value\.trim\(\)\.toLowerCase\(\)/);
    }
    for (const f of ["src/server/api.ts", "src/server/membership.ts", "src/web/app/ui/api.ts", "src/web/admin/main.ts"]) expect(read(f), f).toMatch(/from "[./]+(server\/)?email\.ts"/);
  });

  it("GitHub's owner and repository name rules live in one module", () => {
    for (const f of ["src/web/app/link.ts", "src/web/app/github.ts"]) {
      expect(read(f), f).not.toMatch(/const (OWNER|REPO) = \//);
      expect(read(f), f).toMatch(/from "\.\/(github\/)?names\.ts"/);
    }
  });

  it("every _headers rule carries the middleware's base set: change it once and both follow", async () => {
    const { BASE_HEADERS, headersFor, parseHeaders } = await import("../src/server/headers.ts");
    const { headersFile } = await import("../src/web/build/viewer.ts");
    const { appHeaders } = await import("../src/web/build/app.ts");
    const { adminHeaders } = await import("../src/web/build/admin.ts");
    const { siteHeaders } = await import("../src/web/build/site.ts");
    const base = BASE_HEADERS as Record<string, string>;
    const saved = { ...base };
    try {
      base["strict-transport-security"] = "max-age=63072000; includeSubDomains";
      base["referrer-policy"] = "no-referrer";
      const rules = parseHeaders(headersFile("default-src 'none'") + appHeaders() + siteHeaders() + adminHeaders());
      for (const path of ["/viewer/", "/app/", "/app/worker.js", "/admin/", "/", "/privacy/", "/sample/"]) {
        const h = headersFor(rules, path);
        for (const k of ["x-content-type-options", "referrer-policy", "strict-transport-security"]) expect(h[k], `${path} ${k}`).toBe(base[k]);
        expect(h["permissions-policy"]!.replace("clipboard-write=(self)", "clipboard-write=()"), path).toBe(base["permissions-policy"]);
      }
    } finally {
      Object.assign(base, saved);
    }
  });

  it("the viewer's slider orders findings with the core's own ordering, and the app checks a scope with the core's rule", () => {
    expect(read("src/web/viewer/view.ts")).not.toMatch(/\.sort\(\(a, b\) => \(a\.id < b\.id/);
    expect(read("src/web/viewer/view.ts")).toMatch(/withLargeFileThreshold/);
    expect(read("src/web/app/github.ts")).not.toMatch(/function checkScopeOk/);
    expect(read("src/web/app/github.ts")).toMatch(/scopeFound\(/);
  });
});

describe("P6-8: the build trusts only origins UnderGit owns", () => {
  it("names undergit.pages.dev only, until undergit.dev is bought; one setting adds it", async () => {
    const { SITE_ORIGINS, OWNED_HOSTS } = await import("../src/web/build/viewer.ts");
    const { APP_CSP } = await import("../src/web/build/app.ts");
    const { SAMPLE_CSP } = await import("../src/web/build/site.ts");
    expect(OWNED_HOSTS).toEqual(["undergit.pages.dev"]);
    expect(SITE_ORIGINS).toEqual(["https://undergit.pages.dev"]);
    expect(APP_CSP).toContain("frame-src https://undergit.pages.dev/viewer/;");
    expect(SAMPLE_CSP).toContain("frame-src https://undergit.pages.dev/viewer/;");
    for (const csp of [APP_CSP, SAMPLE_CSP]) expect(csp).not.toMatch(/undergit\.dev/);
  });
});

describe("P6-13: no source file over 400 lines, UnderGit's own LARGE-FILE threshold", () => {
  it("holds for every TypeScript file under src/", () => {
    const walk = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith(".ts") ? [`${dir}/${e.name}`] : []));
    const long = walk("src").map((f) => [f, read(f).split("\n").length - 1] as const).filter(([, n]) => n > 400);
    expect(long).toEqual([]);
  });
});
