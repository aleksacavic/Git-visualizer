// Finds the places a test file starts Git itself (Codex review 6 round 16, BR-90), by reading its syntax rather than
// its text, so a space before the call, an aliased or namespace import, a variable holding the program's name, or a
// shell command line can't hide one. Used by test/fixture-git-calls.test.ts.
import { ts } from "ts-morph";

const SPAWNERS = new Set(["execFileSync", "execFile", "spawnSync", "spawn", "execSync", "exec", "fork"]);
const MODULES = new Set(["node:child_process", "child_process"]);
/** Whether a command line runs Git: `git` as the command of one of its parts, not as an argument (`command -v git`). */
const runsGit = (line: string) =>
  line.split(/[;&|()`\n]|\$\(/).some((part) => /^(?:\s*\w+=\S*)*\s*(?:exec\s+)?(?:\S*\/)?git(?:\.exe)?(?:\s|$)/.test(part));

/** Each place in `source` that starts Git, or that starts a program the guard can't tell isn't Git. */
export function gitSpawns(source: string, fileName: string): string[] {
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
    // const cp = require("node:child_process") and const { execFileSync } = require(...)
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer)) {
      const call = n.initializer;
      if (ts.isIdentifier(call.expression) && call.expression.text === "require" && call.arguments[0] && ts.isStringLiteral(call.arguments[0]) && MODULES.has(call.arguments[0].text)) {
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
    return null;
  };
  const literal = (e: ts.Expression | undefined): string | null =>
    e && (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) ? e.text : null;
  const isExecPath = (e: ts.Expression) =>
    ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "process" && e.name.text === "execPath";

  const visitCalls = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const fn = spawner(n.expression);
      if (fn && SPAWNERS.has(fn)) {
        const first = n.arguments[0];
        const program = literal(first);
        const shell = fn === "execSync" || fn === "exec";
        if (first && isExecPath(first)) {
          // node itself: fine
        } else if (program === null) {
          found.push(`${where(n)}: ${fn} with a program the guard can't read`);
        } else if (shell ? runsGit(program) : /(^|[\\/])git(\.exe|\.cmd)?$/.test(program)) {
          found.push(`${where(n)}: ${fn} starts git`);
        } else if (/(^|[\\/])(ba|da|z)?sh$/.test(program)) {
          const args = n.arguments[1];
          const words = args && ts.isArrayLiteralExpression(args) ? args.elements.map((a) => literal(a as ts.Expression) ?? "\0") : ["\0"];
          if (words.some((w) => w === "\0" || runsGit(w))) found.push(`${where(n)}: ${fn} runs git through a shell`);
        }
      }
    }
    ts.forEachChild(n, visitCalls);
  };
  visitCalls(file);
  return found;
}
