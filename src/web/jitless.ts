// Zod's fast path compiles code with `new Function`, which the site's CSPs refuse (and report as a violation). Whether
// a schema uses it is fixed when the schema is made, so this module runs before any schema exists: the website's
// schema users (src/web/viewer/protocol.ts) import it first. The command line never loads it.
import { z } from "zod";

z.config({ jitless: true });
