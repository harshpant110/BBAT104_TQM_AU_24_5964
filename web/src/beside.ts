import { useEffect } from "react";
import { call } from "./api";

/** Which customer screen stands beside this till. The device remembers it, see My account. */
const KEY = "customer-screen";
export const besideThis = () => localStorage.getItem(KEY) ?? "";
export const putBeside = (id: string) => localStorage.setItem(KEY, id);

/** A screen that cannot be reached never holds up the till. */
const send = (body: string) => {
  const id = besideThis();
  if (id) call("PUT", `customer-screens/${id}/show`, JSON.parse(body), true).catch(() => {});
};

/** Shows the guest what is typed or billed here, a moment after it stops changing. Leaving the page clears it. */
export function useCustomerScreen(shows: { items?: unknown[]; bill_id?: number; amount?: number; paying?: boolean } | null) {
  const body = JSON.stringify(shows ?? {});
  useEffect(() => {
    const timer = setTimeout(() => send(body), 250);
    return () => clearTimeout(timer);
  }, [body]);
  useEffect(() => () => send("{}"), []);
}
