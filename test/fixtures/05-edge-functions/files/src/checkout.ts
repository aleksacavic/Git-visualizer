import { supabase } from "./lib/supabase";

export async function checkout(total: number) {
  await supabase.functions.invoke("create-checkout", { body: { total } });
}

export async function notify(name: string) {
  await supabase.functions.invoke("send-email");
  await supabase.functions.invoke("missing-fn");
  await supabase.functions.invoke(name);
}
