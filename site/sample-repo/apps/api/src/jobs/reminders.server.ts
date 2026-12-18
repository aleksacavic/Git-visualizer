import { db } from "../lib/db.server";

// Every morning, send a reminder for each invoice still unpaid after 30 days.
export function startReminders(): void {
  setInterval(async () => {
    const due = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const { data } = await db.from("invoices").select("id").eq("status", "sent").lt("sent_at", due);
    for (const row of data ?? []) await db.functions.invoke("send-invoice", { body: { id: row.id, reminder: true } });
  }, 86_400_000);
}
