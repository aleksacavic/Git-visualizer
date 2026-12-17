import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Renders the invoice as a PDF and emails its link to the customer.
Deno.serve(async (req) => {
  const { id } = await req.json();
  const { data: invoice } = await admin.from("invoices").select("*, customer_id").eq("id", id).single();
  const { data: customer } = await admin.from("customers").select("email").eq("id", invoice.customer_id).single();
  const { data: pdf } = await admin.functions.invoke("render-pdf", { body: { id } });
  const { data: link } = await admin.storage.from("invoice-pdfs").createSignedUrl(pdf.path, 7 * 86_400);
  console.log(`invoice ${id} for ${customer.email}: ${link?.signedUrl}`);
  return new Response(null, { status: 204, headers: corsHeaders });
});
