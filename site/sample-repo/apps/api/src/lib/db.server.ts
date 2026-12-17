import { createClient } from "@supabase/supabase-js";

// The server's client: the secret key, which bypasses row-level security. It never leaves the server.
export const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
