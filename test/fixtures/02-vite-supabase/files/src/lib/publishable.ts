import { createClient as makeClient } from "@supabase/supabase-js";

// A publishable key is safe in the browser. Its value must never reach a snapshot.
export const publicClient = makeClient("https://example.supabase.co", "sb_publishable_FIXTURE0000VALUE");
