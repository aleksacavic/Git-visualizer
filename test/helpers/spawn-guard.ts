// Finds the places a file starts Git itself (Codex review 6 rounds 16 and 17, BR-90, BR-92, BR-93), by reading its
// syntax rather than its text, so a space before the call, an aliased, namespace, default, dynamic or `require` import,
// element access, a variable holding the program's name, or a shell command line can't hide one. A file allowed to
// start Git (`allowGit`) must still start it as `gitBinary()`, the absolute path the CLI finds, never `git` looked up
// through PATH. Any shell command line is reported unless it is Git discovery (`command -v git`), and so is any call
// whose options ask for a shell or can't be read (round 18, BR-95). The module used straight from an inline `import()`
// or `require()` is followed; loaded anywhere else, it is reported (BR-96). Used by test/fixture-git-calls.test.ts,
// over the tests and over src/.
import { ts } from "ts-morph";

const SPAWNERS = new Set(["execFileSync", "execFile", "spawnSync", "spawn", "execSync", "exec", "fork"]);
const MODULES = new Set(["node:child_process", "child_process"]);
/** The only shell command lines a file may run: Git discovery, which starts no Git. */
const APPROVED_SHELL = new Set(["command -v git"]);
const SHELLS = /(^|[\\/])(ba|da|z|k)?sh(\.exe)?$|(^|[\\/])cmd(\.exe)?$|(^|[\\/])(pwsh|powershell)(\.exe)?$/;

/** Each place in `source` that starts Git, or that starts a program the guard can't tell isn't Git. */
export function gitSpawns(source: string, fileName: string, options: { allowGit?: boolean } = {}): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const named = new Map<string, string>(); // local name -> child_process function
  const namespaces = new Set<string>(); // local names bound to the whole module
  const found: string[] = [];
  const where = (n: ts.Node) => `${fileName}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;

  const visitImports = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && MODULES.has(n.moduleSpecifier.text)) {
      const c = n.importClause;
      if (c?.name) namespaces.add(c.name.text);
      const b = c?.namedBindings;
      if (b && ts.isNamespaceImport(b)) namespaces.add(b.name.text);
      if (b && ts.isNamedImports(b)) for (const e of b.elements) named.set(e.name.text, (e.propertyName ?? e.name).text);
    }
    // const cp = require("node:child_process"), const { execFileSync } = require(...), and the same with
    // `await import(...)` (BR-93).
    const init = n && ts.isVariableDeclaration(n) && n.initializer ? (ts.isAwaitExpression(n.initializer) ? n.initializer.expression : n.initializer) : undefined;
    if (ts.isVariableDeclaration(n) && init && ts.isCallExpression(init)) {
      const call = init;
      const loads = (ts.isIdentifier(call.expression) && call.expression.text === "require") || call.expression.kind === ts.SyntaxKind.ImportKeyword;
      if (loads && call.arguments[0] && ts.isStringLiteral(call.arguments[0]) && MODULES.has(call.arguments[0].text)) {
        if (ts.isIdentifier(n.name)) namespaces.add(n.name.text);
        else if (ts.isObjectBindingPattern(n.name)) for (const e of n.name.elements) if (ts.isIdentifier(e.name)) named.set(e.name.text, (e.propertyName && ts.isIdentifier(e.propertyName) ? e.propertyName : e.name).text);
      }
    }
    ts.forEachChild(n, visitImports);
  };
  visitImports(file);

  /** `e` without parentheses or `await`. */
  const bare = (e: ts.Expression): ts.Expression => {
    while (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e)) e = e.expression;
    return e;
  };
  /** An inline `import("node:child_process")` or `require("child_process")`. */
  const loadsModule = (e: ts.Node): e is ts.CallExpression =>
    ts.isCallExpression(e) && ((ts.isIdentifier(e.expression) && e.expression.text === "require") || e.expression.kind === ts.SyntaxKind.ImportKeyword) &&
    !!e.arguments[0] && ts.isStringLiteral(e.arguments[0]) && MODULES.has(e.arguments[0].text);
  /** The whole module: a name bound to it, or an inline load of it (BR-96). */
  const isModule = (e: ts.Expression): boolean => {
    const b = bare(e);
    return (ts.isIdentifier(b) && namespaces.has(b.text)) || loadsModule(b);
  };
  const spawner = (callee: ts.Expression): string | null => {
    if (ts.isIdentifier(callee) && named.has(callee.text)) return named.get(callee.text)!;
    if (ts.isPropertyAccessExpression(callee) && isModule(callee.expression) && SPAWNERS.has(callee.name.text)) return callee.name.text;
    // cp["execFileSync"] (BR-93); an index the guard can't read is reported too.
    if (ts.isElementAccessExpression(callee) && isModule(callee.expression)) {
      const key = callee.argumentExpression;
      return ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key) ? (SPAWNERS.has(key.text) ? key.text : null) : "an unreadable function";
    }
    return null;
  };
  const literal = (e: ts.Expression | undefined): string | null =>
    e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null;
  const isExecPath = (e: ts.Expression) =>
    ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "process" && e.name.text === "execPath";

  const isGitBinary = (e: ts.Expression) =>
    ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "gitBinary" && e.arguments.length === 0;

  /** Why a call's options are a problem: a shell asked for, or options the guard can't read (BR-95); else null. */
  // The options are the object after the program (no argument list) or the third argument; the second is otherwise
  // the program's arguments (a list, or a name holding one) and a function is the callback.
  const optionsProblem = (args: readonly ts.Expression[]): string | null => {
    const second = args[1], third = args[2];
    const candidates = [second && ts.isObjectLiteralExpression(second) ? second : undefined, third].filter((a): a is ts.Expression => !!a);
    for (const a of candidates) {
      if (ts.isArrowFunction(a) || ts.isFunctionExpression(a)) continue; // the callback
      if (!ts.isObjectLiteralExpression(a)) return "options the guard can't read";
      for (const p of a.properties) {
        if (ts.isSpreadAssignment(p)) return "options the guard can't read";
        const key = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : p.name ? null : "";
        if (key === null) return "options the guard can't read";
        if (key !== "shell") continue;
        if (!ts.isPropertyAssignment(p) || p.initializer.kind !== ts.SyntaxKind.FalseKeyword) return "options that ask for a shell";
      }
    }
    return null;
  };
  /** Whether an inline load of the module is used where the guard follows it: a binding, or a spawning call on it. */
  const followed = (load: ts.CallExpression): boolean => {
    let e: ts.Node = load;
    while (ts.isParenthesizedExpression(e.parent) || ts.isAwaitExpression(e.parent)) e = e.parent;
    const p = e.parent;
    if (ts.isVariableDeclaration(p) && p.initializer === e) return true;
    // Called straight away as one of its spawning functions, which the call check then reads.
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === e) return ts.isCallExpression(p.parent) && p.parent.expression === p && spawner(p) !== null;
    return false;
  };

  const visitCalls = (n: ts.Node): void => {
    if (loadsModule(n) && !followed(n)) found.push(`${where(n)}: child_process loaded where the guard can't follow it`);
    if (ts.isCallExpression(n)) {
      const fn = spawner(n.expression);
      if (fn) {
        const first = n.arguments[0];
        const program = literal(first);
        const badOptions = optionsProblem(n.arguments);
        if (!SPAWNERS.has(fn)) found.push(`${where(n)}: ${fn} from child_process`);
        else if (fn === "execSync" || fn === "exec") {
          if (program === null || !APPROVED_SHELL.has(program)) found.push(`${where(n)}: ${fn} runs a shell command line`);
        } else if (badOptions) {
          found.push(`${where(n)}: ${fn} with ${badOptions}`);
        } else if (first && isExecPath(first)) {
          // node itself: fine
        } else if (first && isGitBinary(first)) {
          if (!options.allowGit) found.push(`${where(n)}: ${fn} starts git`);
        } else if (program === null) {
          found.push(`${where(n)}: ${fn} with a program the guard can't read`);
        } else if (/(^|[\\/])git(\.exe|\.cmd)?$/.test(program)) {
          found.push(`${where(n)}: ${fn} starts git${options.allowGit ? " through PATH: use gitBinary()" : ""}`);
        } else if (SHELLS.test(program)) {
          const args = n.arguments[1];
          const words = args && ts.isArrayLiteralExpression(args) ? args.elements.map((a: ts.Expression) => literal(a)) : [null];
          const line = words.length === 2 && words[0] === "-c" ? words[1] : null;
          if (line === null || line === undefined || !APPROVED_SHELL.has(line)) found.push(`${where(n)}: ${fn} runs a shell command line`);
        }
      }
    }
    ts.forEachChild(n, visitCalls);
  };
  visitCalls(file);
  return found;
}
