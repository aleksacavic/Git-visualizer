import { useOrders } from "./hooks/useOrders";
import { uploadAvatar, totals } from "./uploads";

export function App() {
  const { load } = useOrders();
  return <button onClick={() => { load(); totals(); uploadAvatar(new Blob()); }}>Load</button>;
}
