import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

type Customer = { id: number; name: string; email: string };

export function CustomerList() {
  const [rows, setRows] = useState<Customer[]>([]);
  useEffect(() => {
    supabase.from("customers").select("id, name, email").order("name").then(({ data }) => setRows(data ?? []));
  }, []);
  return <ul>{rows.map((c) => <li key={c.id}>{c.name}</li>)}</ul>;
}
