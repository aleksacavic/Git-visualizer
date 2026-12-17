import { Hono } from "hono";
import { invoices } from "./routes/invoices.server";
import { payments } from "./routes/payments.server";
import { startReminders } from "./jobs/reminders.server";

const app = new Hono();
app.route("/invoices", invoices);
app.route("/payments", payments);
startReminders();

export default app;
