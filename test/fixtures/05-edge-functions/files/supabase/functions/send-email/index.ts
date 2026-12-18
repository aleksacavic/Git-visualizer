import { corsHeaders } from "../_shared/cors.ts";

Deno.serve(() => new Response("sent", { headers: corsHeaders }));
