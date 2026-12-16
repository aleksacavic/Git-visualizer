"use server";
import { createClient } from "@supabase/supabase-js";

// A server action: imported by a client component, but it runs on the server. Must not be flagged.
const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

export async function archive(id: number) {
  await admin.from("invoices").update({ archived: true }).eq("id", id);
}
