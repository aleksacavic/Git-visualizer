import { createClient } from "@supabase/supabase-js";

// A NEXT_PUBLIC_ variable is inlined into the browser bundle: imported by a client component, the service_role key
// really ships to every visitor.
const SERVICE_KEY = process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY ?? "";

export const leakyAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, SERVICE_KEY);
