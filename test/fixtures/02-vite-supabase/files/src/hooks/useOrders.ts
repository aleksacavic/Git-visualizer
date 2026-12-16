import { supabase } from "../lib/supabase";

export function useOrders() {
  const load = async () => {
    const { data } = await supabase.from("orders").select("*");
    return data;
  };
  return { load };
}

export async function addOrder(total: number) {
  await supabase.from("orders").insert({ total }).select();
  await supabase.from("orders").insert({ total: total * 2 });
}

export const anyTable = (name: string) => supabase.from(name).select();
