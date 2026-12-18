// The TypeScript parser, reached only through this module (docs/architecture.md §4): the core uses createSourceFile,
// parseConfigFileTextToJson, the syntax predicates and traversal. It is the TypeScript that ts-morph bundles, the
// same version in the command line and in the browser bundle (test/core-worker.test.ts compares ts.version).
// Nothing is type-checked, resolved through node_modules or executed (AGENTS.md P0).
export { ts } from "ts-morph";
