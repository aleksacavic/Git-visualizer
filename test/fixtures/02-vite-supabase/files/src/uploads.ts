import { supabase } from "./lib/supabase";
import { publicClient } from "./lib/publishable";

export async function uploadAvatar(file: Blob) {
  await supabase.storage.from("avatars").upload("me.png", file);
  return publicClient.storage.from("avatars").getPublicUrl("me.png");
}

export async function totals() {
  return supabase.rpc("get_totals", { since: "2026-01-01" });
}

// Not Supabase: these must not be read as table access.
export const letters = Array.from("abc");
export const bytes = Buffer.from("abc");
