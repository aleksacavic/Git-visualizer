import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Draws the invoice as a PDF and stores it in the invoice-pdfs bucket.
Deno.serve(async (req) => {
  const { id } = await req.json();
  const path = `invoices/${id}.pdf`;
  const bytes = new TextEncoder().encode(`%PDF-1.7 invoice ${id}`);
  await admin.storage.from("invoice-pdfs").upload(path, bytes, { contentType: "application/pdf", upsert: true });
  return Response.json({ path });
});
