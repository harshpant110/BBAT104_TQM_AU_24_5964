import { useEffect } from "react";
import { call } from "./api";

/** What stands beside this device: a screen that faces the guests, and a printer. The device remembers it, see My account. */
export type Beside = "customer-screen" | "printer";
export const besideThis = (what: Beside) => localStorage.getItem(what) ?? "";
export const putBeside = (what: Beside, id: string) => localStorage.setItem(what, id);

/** A screen that cannot be reached never holds up the till. */
const send = (body: string) => {
  const id = besideThis("customer-screen");
  if (id) call("PUT", `customer-screens/${id}/show`, JSON.parse(body), true).catch(() => {});
};

/** Shows the guest what is typed or billed here, a moment after it stops changing. Leaving the page clears it. */
export function useCustomerScreen(shows: { items?: unknown[]; bill_id?: number; order_id?: number; amount?: number; paying?: boolean } | null) {
  const body = JSON.stringify(shows ?? {});
  useEffect(() => {
    const timer = setTimeout(() => send(body), 250);
    return () => clearTimeout(timer);
  }, [body]);
  useEffect(() => () => send("{}"), []);
}

