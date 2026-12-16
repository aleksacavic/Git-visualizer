// Facts that come from which files exist: test files, Docker, compose, CI, env examples (spec §3.3, §4).
import type { Fact, FileEntry } from "../schema.ts";
import { CODE_LANGS, isTestData } from "./classify.ts";
import { decodeText } from "../text.ts";

const TEST_FILE = /\.(test|spec|e2e|cy)\.[cm]?[jt]sx?$/;
const E2E_DIRS = new Set(["e2e", "cypress", "playwright"]);
const RUNNERS: [RegExp, string][] = [
  [/["']@playwright\/test["']/, "playwright"],
  [/["']cypress["']|\bcy\.(visit|get)\(/, "cypress"],
  [/["']vitest["']/, "vitest"],
  [/["']@jest\/globals["']|\bjest\.(fn|mock)\(/, "jest"],
  [/["']node:test["']/, "node:test"],
];

/** A test file is a test-category code file named like a test, or inside a __tests__ folder. Helpers are not. */
export function isTestFile(f: FileEntry): boolean {
  if (f.category !== "test" || !CODE_LANGS.has(f.language) || f.language === "dts" || isTestData(f.path)) return false;
  const name = f.path.slice(f.path.lastIndexOf("/") + 1);
  return TEST_FILE.test(name) || f.path.split("/").includes("__tests__");
}

export function projectFileFacts(inventory: FileEntry[], contentOf: (path: string) => Uint8Array | null): Fact[] {
  const facts: Fact[] = [];
  for (const f of inventory) {
    const name = f.path.slice(f.path.lastIndexOf("/") + 1);
    const ev = [{ file: f.path }];
    if (isTestFile(f)) {
      const head = contentOf(f.path)?.subarray(0, 64 * 1024);
      const text = head ? decodeText(head) : "";
      const runner = RUNNERS.find(([re]) => re.test(text))?.[1] ?? null;
      const dirs = f.path.split("/").slice(0, -1);
      const e2e = runner === "playwright" || runner === "cypress" || /\.(e2e|cy)\./.test(name) || dirs.some((d) => E2E_DIRS.has(d));
      const unit = !e2e && (runner !== null || /\.(test|spec)\./.test(name));
      facts.push({ id: `test-file:${f.path}`, kind: "test-file", data: { path: f.path, type: e2e ? "e2e" : unit ? "unit" : "unknown", runner }, evidence: ev });
      continue;
    }
    if (f.category === "vendored" || f.category === "generated" || f.category === "test") continue; // fixtures and test data are not the project's own deploy setup
    if (/^Dockerfile(\..+)?$/.test(name) || name.endsWith(".Dockerfile"))
      facts.push({ id: `deploy.docker:${f.path}`, kind: "deploy.docker", data: { path: f.path }, evidence: ev });
    else if (/^(docker-)?compose(\..+)?\.ya?ml$/.test(name))
      facts.push({ id: `deploy.compose:${f.path}`, kind: "deploy.compose", data: { path: f.path }, evidence: ev });
    else if (/^\.env(\..+)?\.(example|sample|template)$|^\.env\.(example|sample|template)$/.test(name))
      facts.push({ id: `env.example:${f.path}`, kind: "env.example", data: { path: f.path }, evidence: ev });
    else {
      const provider = ciProvider(f.path);
      if (provider) facts.push({ id: `deploy.ci:${f.path}`, kind: "deploy.ci", data: { path: f.path, provider }, evidence: ev });
    }
  }
  return facts;
}

function ciProvider(path: string): string | null {
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return "github-actions";
  if (path === ".gitlab-ci.yml") return "gitlab-ci";
  if (path === ".circleci/config.yml") return "circleci";
  if (path === "azure-pipelines.yml") return "azure-pipelines";
  if (path === "bitbucket-pipelines.yml") return "bitbucket-pipelines";
  return null;
}
