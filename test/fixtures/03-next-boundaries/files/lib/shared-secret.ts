import { createClient } from "@supabase/supabase-js";

// Reached from server and client code alike, through lib/shared-data.ts. Its value must never reach a snapshot.
export const sharedClient = createClient("https://example.supabase.co", "sb_secret_FIXTURE0000SECRET");
