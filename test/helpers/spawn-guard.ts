// Finds the places a file starts Git itself (Codex review 6 rounds 16 and 17, BR-90, BR-92, BR-93), by reading its
// syntax rather than its text, so a space before the call, an aliased, namespace, default, dynamic or `require` import,
// element access, a variable holding the program's name, or a shell command line can't hide one. A file allowed to
// start Git (`allowGit`) must still start it as `gitBinary()`, the absolute path the CLI finds, never `git` looked up
// through PATH. Any shell command line is reported unless it is Git discovery (`command -v git`). Used by
// test/fixture-git-calls.test.ts, over the tests and over src/.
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

  const spawner = (callee: ts.Expression): string | null => {
    if (ts.isIdentifier(callee) && named.has(callee.text)) return named.get(callee.text)!;
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && namespaces.has(callee.expression.text) && SPAWNERS.has(callee.name.text)) return callee.name.text;
    // cp["execFileSync"] (BR-93); an index the guard can't read is reported too.
    if (ts.isElementAccessExpression(callee) && ts.isIdentifier(callee.expression) && namespaces.has(callee.expression.text)) {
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

  const visitCalls = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const fn = spawner(n.expression);
      if (fn) {
        const first = n.arguments[0];
        const program = literal(first);
        if (!SPAWNERS.has(fn)) found.push(`${where(n)}: ${fn} from child_process`);
        else if (fn === "execSync" || fn === "exec") {
          if (program === null || !APPROVED_SHELL.has(program)) found.push(`${where(n)}: ${fn} runs a shell command line`);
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
