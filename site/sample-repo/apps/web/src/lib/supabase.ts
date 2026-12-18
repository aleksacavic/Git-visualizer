import { createClient } from "@supabase/supabase-js";

// The browser's client: the publishable key every visitor gets. Row-level security guards the data.
export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);
