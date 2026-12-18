import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { formatMoney } from "@acme/billing/money/format";
import { invoiceTotal, type Invoice } from "@acme/billing/invoices/totals";

export function InvoiceDetail({ id }: { id: number }) {
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  useEffect(() => {
    supabase.from("invoices").select("*").eq("id", id).single().then(({ data }) => setInvoice(data));
  }, [id]);
  return invoice ? <h1>{invoice.number}: {formatMoney(invoiceTotal(invoice))}</h1> : null;
}
