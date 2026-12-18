// The scan worker's TypeScript (docs/architecture.md §4 "As built in step D"): the very file ts-morph bundles and
// re-exports as `ts` (@ts-morph/common's typescript.js), without ts-morph's own wrapper, which the core never uses.
// src/web/build/app.ts points the worker's `ts-morph` import here; the command line keeps importing ts-morph. The same
// TypeScript either way: test/app-units.test.ts checks it is the same module, and test/app.test.ts scans a fixture
// through the built worker and matches the command line's snapshot byte for byte.
import ts from "@ts-morph/common/dist/typescript.js";

export { ts };
