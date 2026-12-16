import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

// service_role inside an edge function runs on Supabase's servers: must not be flagged.
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async (req) => {
  const body = await req.json();
  await admin.from("orders").insert({ total: body.total });
  return new Response("ok", { headers: corsHeaders });
});
