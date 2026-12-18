// UnderGit's hourly Worker (docs/architecture.md §9): bound to the same D1 database as the site, run by a cron
// trigger every hour. The work is src/server/hourly.ts. Deployed with Wrangler from a configuration written locally
// from worker/wrangler.template.toml (the database's id is never in the repository, D-10).
import type { Env } from "../src/server/env.ts";
import { hourly } from "../src/server/hourly.ts";

type Controller = { scheduledTime: number; cron: string };
type Ctx = { waitUntil(p: Promise<unknown>): void };

export default {
  async scheduled(controller: Controller, env: Env, ctx: Ctx): Promise<void> {
    ctx.waitUntil(hourly(env, new Date(controller.scheduledTime)).then((r) => console.log(JSON.stringify(r))));
  },
};
