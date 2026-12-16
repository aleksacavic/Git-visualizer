import { createClient } from "@supabase/supabase-js";

// Imported from server and client code alike. Its value must never reach a snapshot.
export const sharedClient = createClient("https://example.supabase.co", "sb_secret_FIXTURE0000SECRET");
