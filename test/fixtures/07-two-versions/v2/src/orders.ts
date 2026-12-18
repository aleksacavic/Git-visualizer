import { createClient } from "@supabase/supabase-js";

const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);

// New in v2: browser code reading a table no migration protects.
export const listOrders = () => supabase.from("orders").select("*");
