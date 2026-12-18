import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Starts a payment for an invoice and returns the provider's checkout address.
Deno.serve(async (req) => {
  const { invoiceId } = await req.json();
  const { data } = await admin.from("payments").insert({ invoice_id: invoiceId, status: "pending" }).select().single();
  return Response.json({ url: `https://pay.example.com/checkout/${data.id}` }, { headers: corsHeaders });
});
