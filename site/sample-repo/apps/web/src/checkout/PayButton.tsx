import { supabase } from "../lib/supabase";
import { formatMoney } from "@acme/billing/money/format";

export function PayButton({ invoiceId, amount = 0 }: { invoiceId: number; amount?: number }) {
  const pay = async () => {
    const { data } = await supabase.functions.invoke("create-payment", { body: { invoiceId } });
    if (data?.url) location.assign(data.url);
  };
  return <button onClick={pay}>Pay {formatMoney(amount)}</button>;
}
