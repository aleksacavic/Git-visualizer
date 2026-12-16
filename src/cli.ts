#!/usr/bin/env node
// The `undergit` command's entry point (`node src/cli.ts`, the package's bin). The command itself is src/node/cli.ts.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { main } from "./node/cli.ts";

export { main };

// import.meta.main is in Node 22.18+; the fallback compares this file with the script Node was started with.
const isMain = import.meta.main ?? (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)));
if (isMain) process.exitCode = main(process.argv.slice(2));
