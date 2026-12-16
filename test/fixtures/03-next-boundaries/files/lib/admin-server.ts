import { createClient } from "@supabase/supabase-js";

// service_role in server-only code: must not be flagged.
export const adminClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
