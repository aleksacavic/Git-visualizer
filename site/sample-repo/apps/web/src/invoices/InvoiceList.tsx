import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { formatMoney } from "@acme/billing/money/format";
import { invoiceTotal, type Invoice } from "@acme/billing/invoices/totals";

export function InvoiceList() {
  const [rows, setRows] = useState<Invoice[]>([]);
  useEffect(() => {
    supabase.from("invoices").select("id, number, lines, status").order("number").then(({ data }) => setRows(data ?? []));
  }, []);
  return (
    <ul>
      {rows.map((i) => (
        <li key={i.id}>{i.number}: {formatMoney(invoiceTotal(i))}</li>
      ))}
    </ul>
  );
}
