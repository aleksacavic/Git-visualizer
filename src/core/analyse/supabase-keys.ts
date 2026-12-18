// The kind of key a Supabase client is created with (spec §3.3, §4): publishable, anon, secret or service_role, from
// a literal's prefix or JWT role claim, or from the name of the variable, constant or property holding it. The value
// itself is only looked at, never kept (AGENTS.md P0).
import { ts } from "../ts.ts";
import { decodeBase64Url, decodeText } from "../text.ts";

export type KeyKind = "publishable" | "anon" | "secret" | "service_role" | "unknown";
export type KeyEvidence = "literal-prefix" | "env-name" | "unknown";
/** Whether the key itself reaches a browser bundle: a literal or a public-prefixed variable does; others don't. */
export type Exposure = "bundled" | "server-only" | "unknown";
/** [kind, evidence, exposure, the environment variable's name when it came from one]. */
export type KeyInfo = [KeyKind, KeyEvidence, Exposure, string | null];
/** Environment variables bundlers put into browser code (D-8): Next, Vite, SvelteKit/Astro, Expo, CRA, Nuxt, Gatsby. */
const PUBLIC_ENV = /^(NEXT_PUBLIC_|VITE_|PUBLIC_|EXPO_PUBLIC_|REACT_APP_|NUXT_PUBLIC_|GATSBY_)/;
const NONE: KeyInfo = ["unknown", "unknown", "unknown", null];
const KEY_RANK: Record<KeyKind, number> = { unknown: 0, publishable: 1, anon: 2, secret: 3, service_role: 4 };

export function unwrap(e: ts.Expression): ts.Expression {
  let x = e;
  for (;;) {
    if (ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isAwaitExpression(x) || ts.isTypeAssertionExpression(x)) x = x.expression;
    else return x;
  }
}

export function literal(e: ts.Expression | undefined): string | null {
  if (!e) return null;
  const x = unwrap(e);
  return ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x) ? x.text : null;
}

export type Lookup = (name: string) => [ts.Expression, ts.SourceFile] | null;

/** The auth-helpers factories take the key as a `supabaseKey` option, in any object argument. */
export function optionKey(args: ts.NodeArray<ts.Expression>, sf: ts.SourceFile, lookup: Lookup): KeyInfo {
  for (const a of args) {
    const x = unwrap(a);
    if (!ts.isObjectLiteralExpression(x)) continue;
    const p = x.properties.find((q) => ts.isPropertyAssignment(q) && (ts.isIdentifier(q.name) || ts.isStringLiteral(q.name)) && q.name.text === "supabaseKey");
    if (p && ts.isPropertyAssignment(p)) return classifyKey(p.initializer, sf, lookup);
  }
  return NONE;
}

/**
 * The kind of key passed to a client factory. A literal is told by its prefix (sb_publishable_, sb_secret_) or, for a
 * legacy JWT key, by its `role` claim; an environment variable, constant or property by its name. Constants are
 * followed through enclosing scopes, object-literal constants and named imports from local files; of `a ?? b`,
 * `a || b` and `c ? a : b` the most powerful kind wins. The value itself is never kept.
 */
export function classifyKey(arg: ts.Expression | undefined, sf: ts.SourceFile, lookup: Lookup = () => null, depth = 0): KeyInfo {
  const none = NONE;
  if (!arg || depth > 5) return none;
  const x = unwrap(arg);
  const again = (e: ts.Expression, file = sf) => classifyKey(e, file, file === sf ? lookup : () => null, depth + 1);
  if (ts.isBinaryExpression(x) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(x.operatorToken.kind)) return worst(again(x.left), again(x.right));
  if (ts.isConditionalExpression(x)) return worst(again(x.whenTrue), again(x.whenFalse));
  const lit = literal(x) ?? (ts.isTemplateExpression(x) ? x.head.text : null);
  if (lit !== null) {
    const k = literalKind(lit);
    return k === "unknown" ? none : [k, "literal-prefix", "bundled", null];
  }
  const env = envName(x);
  if (env !== null) return named(env, PUBLIC_ENV.test(env) ? "bundled" : "server-only", env);
  if (ts.isIdentifier(x)) {
    const decl = findInScope(x, x.text);
    if (decl?.initializer) {
      const inner = again(decl.initializer);
      if (inner[0] !== "unknown") return inner;
    } else {
      const imported = lookup(x.text);
      if (imported) {
        const inner = again(imported[0], imported[1]);
        if (inner[0] !== "unknown") return inner;
      }
    }
    return named(x.text, "unknown", null);
  }
  if (ts.isPropertyAccessExpression(x)) {
    const obj = unwrap(x.expression);
    const decl = ts.isIdentifier(obj) ? findInScope(obj, obj.text) : null;
    const init = decl?.initializer && unwrap(decl.initializer);
    if (init && ts.isObjectLiteralExpression(init)) {
      const p = init.properties.find((q) => ts.isPropertyAssignment(q) && (ts.isIdentifier(q.name) || ts.isStringLiteral(q.name)) && q.name.text === x.name.text);
      if (p && ts.isPropertyAssignment(p)) {
        const inner = again(p.initializer);
        if (inner[0] !== "unknown") return inner;
      }
    }
    return named(x.name.text, "unknown", null);
  }
  return none;
}

function named(name: string, exposure: Exposure, env: string | null): KeyInfo {
  const k = nameKind(name);
  return k === "unknown" ? NONE : [k, "env-name", exposure, env];
}

function worst(a: KeyInfo, b: KeyInfo): KeyInfo {
  return KEY_RANK[b[0]] > KEY_RANK[a[0]] ? b : a;
}

function literalKind(v: string): KeyKind {
  if (v.startsWith("sb_publishable_")) return "publishable";
  if (v.startsWith("sb_secret_")) return "secret";
  const parts = v.split(".");
  if (parts.length === 3 && parts[0]!.startsWith("eyJ")) {
    try {
      const role = (JSON.parse(decodeText(decodeBase64Url(parts[1]!))) as { role?: unknown }).role;
      if (role === "anon") return "anon";
      if (role === "service_role") return "service_role";
    } catch {
      return "unknown";
    }
  }
  return "unknown";
}

/** SUPABASE_SERVICE_ROLE_KEY and SUPABASE_SERVICE_KEY → service_role, SUPABASE_SECRET_KEY → secret, …_PUBLISHABLE_KEY, …_ANON_KEY. */
export function nameKind(name: string): KeyKind {
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (n.includes("servicerole")) return "service_role";
  if (n.includes("service") && n.includes("key")) return "service_role"; // SUPABASE_SERVICE_KEY (D-8)
  if (n.includes("secret")) return "secret";
  if (n.includes("publishable")) return "publishable";
  if (n.includes("anon")) return "anon";
  return "unknown";
}

/** `process.env.X`, `process.env["X"]`, `import.meta.env.X`, `Deno.env.get("X")` → X. */
function envName(x: ts.Expression): string | null {
  const isEnvObject = (e: ts.Expression): boolean => {
    const u = unwrap(e);
    if (!ts.isPropertyAccessExpression(u) || u.name.text !== "env") return false;
    const o = unwrap(u.expression);
    return (ts.isIdentifier(o) && o.text === "process") || ts.isMetaProperty(o);
  };
  if (ts.isPropertyAccessExpression(x) && isEnvObject(x.expression)) return x.name.text;
  if (ts.isElementAccessExpression(x) && isEnvObject(x.expression)) return literal(x.argumentExpression);
  if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === "get") {
    const o = unwrap(x.expression.expression);
    if (ts.isPropertyAccessExpression(o) && o.name.text === "env" && ts.isIdentifier(o.expression) && o.expression.text === "Deno") return literal(x.arguments[0]);
  }
  return null;
}

/** The variable declaration a name refers to: the nearest enclosing block, function body or file that declares it. */
function findInScope(node: ts.Node, name: string): ts.VariableDeclaration | null {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if (!ts.isBlock(p) && !ts.isSourceFile(p) && !ts.isModuleBlock(p) && !ts.isCaseClause(p) && !ts.isDefaultClause(p)) continue;
    for (const st of p.statements) {
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) return d;
    }
  }
  return null;
}

/** A top-level variable declaration of a file, by name. */
export function findDecl(sf: ts.SourceFile, name: string): ts.VariableDeclaration | null {
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) return d;
  }
  return null;
}
