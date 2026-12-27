import type { ReactNode } from "react";
import { Link } from "react-router";
import { PageHead } from "../ui";

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
    <div className="mt-3 flex flex-col gap-3 text-[15px] leading-relaxed text-muted-foreground [&_code]:rounded [&_code]:bg-card [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-foreground [&_strong]:text-foreground [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-1.5 [&_ul]:ps-5">
      {children}
    </div>
  </section>
);
const Sample = ({ children }: { children: string }) => (
  <pre className="overflow-x-auto rounded-xl border border-border bg-card p-4 font-mono text-xs leading-relaxed text-foreground">{children}</pre>
);

const CALLS = `GET  /connect/menu                              View menu
POST /connect/orders                            Create orders
GET  /connect/orders?day=2026-12-24&after=0     View order status
GET  /connect/orders/{id}                       View order status
GET  /connect/booking-times?day=…&guests=4      Book tables
POST /connect/bookings                          Book tables`;

/** For the person who connects another program. In English only, like the names in it. */
export function ApiDocs() {
  const address = `${location.origin}/api`;
  return (
    <div className="mx-auto w-full max-w-3xl" lang="en">
      <PageHead title="API & MCP" />
      <div className="mt-4 flex flex-col gap-10">
        <Part title="Two ways to connect">
          <p>
            RestroFlow has two kinds of keys. Both are made under{" "}
            <Link to="/settings/api-keys" className="text-primary underline underline-offset-4">
              Settings, API keys
            </Link>
            .
          </p>
          <ul>
            <li>
              <strong>Personal key, for the MCP server.</strong> Connects an AI client such as Claude Desktop, or any{" "}
              <a href="https://modelcontextprotocol.io" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
                Model Context Protocol
              </a>{" "}
              client. It works as you, with exactly your permissions.
            </li>
            <li>
              <strong>Integration key, for the REST API.</strong> Lets the backend of your own website read the menu, place orders and book tables. It belongs
              to no staff account and can only do what you ticked.
            </li>
          </ul>
        </Part>
        <Part title="MCP server">
          <p>
            Point your MCP client at <code>{address}/mcp</code> with the header <code>{"Authorization: Bearer <key>"}</code>. Each tool is a call that a page of
            RestroFlow makes too, with the same checks, and shows in the audit log with the name of the key. Accounts, roles, wages, backups and keys cannot be
            reached.
          </p>
          <ul>
            <li>dashboard_summary, list_reports, run_report, profit_and_loss, gst_report: for whoever may see reports and profit</li>
            <li>list_open_orders, order_history, get_order, create_order, send_dishes, cancel_order: for whoever takes orders</li>
            <li>list_bills, get_bill, refund_order: for whoever takes payments; a refund needs its own permission</li>
            <li>list_reservations, create_reservation, update_reservation, update_reservation_status: for whoever manages bookings</li>
            <li>get_menu and the tools to create, change, sort, price and remove categories and items: for whoever manages the menu</li>
            <li>list_tables and the tools to create, change and remove tables and floors: for whoever manages tables</li>
            <li>list_ingredients, create_ingredient, get_recipe, set_recipe: for whoever manages stock</li>
            <li>
              clock_in, clock_out: for yourself. list_attendance, list_shifts, list_leave_requests, decide_leave_request, staff_performance: for whoever plans
              staff
            </li>
            <li>list_expenses, list_customers, list_coupons, list_promotions, list_equipment</li>
          </ul>
        </Part>
        <Part title="Integration API">
          <p>
            Base address: <code>{address}</code>. It is meant for calls from server to server, so never put the key in the JavaScript of a page. Amounts are
            whole paise: 100 is one rupee.
          </p>
          <Sample>{CALLS}</Sample>
          <p>Placing an order:</p>
          <Sample>{`curl -X POST ${address}/connect/orders \\
  -H "Authorization: Bearer rf_..." \\
  -H "Content-Type: application/json" \\
  -d '{
    "number": "WEB-1043",
    "name": "Asha",
    "phone": "+91 98765 43210",
    "items": [{ "dish_id": 7, "quantity": 2 }]
  }'`}</Sample>
          <p>
            <code>number</code> is your own number for the order. Sent again, it returns the same order, so repeat a call whenever you got no answer. The totals
            always come from RestroFlow.
          </p>
          <p>Booking a table:</p>
          <Sample>{`curl -X POST ${address}/connect/bookings \\
  -H "Authorization: Bearer rf_..." \\
  -H "Content-Type: application/json" \\
  -d '{
    "number": "WEB-B-17",
    "name": "Asha",
    "phone": "+91 98765 43210",
    "guests": 4,
    "starts_at": "2026-12-31T19:30:00+05:30"
  }'`}</Sample>
        </Part>
        <Part title="Security">
          <ul>
            <li>An integration key can only do what its permissions allow, until its last day, and at most 120 calls a minute.</li>
            <li>A personal key has all your permissions. Revoke it at once if somebody else may have seen it, as you would change a password.</li>
            <li>Every key is shown once. After that only its last four characters are known.</li>
            <li>Revoking a key works at once.</li>
          </ul>
          <p>The file docs/guides/integrations.md of the project describes every field, the error codes and the signed messages.</p>
        </Part>
      </div>
    </div>
  );
}
