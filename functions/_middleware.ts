// UnderGit's one Pages Function (docs/architecture.md §9): every request passes through the middleware of
// src/server/middleware.ts (dist/_routes.json includes every path; the project's Functions fail closed). The header
// rules are the text of dist/_headers, which `npm run build` also writes into src/server/headers.generated.js
// (gitignored), so the middleware and Pages apply the same headers. Wrangler bundles this file at deployment.
import { parseHeaders } from "../src/server/headers.ts";
import { makeMiddleware } from "../src/server/middleware.ts";
import type { Env } from "../src/server/env.ts";
import { HEADERS } from "../src/server/headers.generated.js";

const handle = makeMiddleware({ rules: parseHeaders(HEADERS) });

type Context = { request: Request; env: Env; next: () => Promise<Response> };

export const onRequest = (context: Context): Promise<Response> => handle(context.request, context.env, () => context.next());
