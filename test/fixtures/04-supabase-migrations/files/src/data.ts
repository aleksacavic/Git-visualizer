import { createClient } from "@supabase/supabase-js";

const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);

export async function loadAll() {
  await supabase.from("orders").select("*");
  await supabase.from("audit_log").select("*");
  await supabase.from("legacy").select("*");
  await supabase.from("posts").select("*");
  await supabase.from("notes").select("*");
  await supabase.from("dynamic_t").select("*");
  await supabase.from("Mixed Case").select("*");
  await supabase.from("renamed").select("*");
}
