import { createClient } from "@supabase/supabase-js";

const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

// Imported by a client component: the service_role key ends up in the browser.
export const leakyAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, SERVICE_KEY);
