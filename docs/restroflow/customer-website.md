# Customer website, customer accounts and Dine-in Ordering (2026-12-22)

## Staff: Dine-in Ordering (`/dine-in`)

The POS order screen with another front door: `components/pos/pos-screen.tsx` with `variant="dine-in"`. It opens on the
floor plan, keeps the chosen table on screen and ends in `dine-in-payment.tsx` instead of the POS checkout.

- Access is `orders.create` (Manager, Cashier, Waiter), the same permission as the POS. Taking money still needs
  `payments.collect`: a Waiter gets "Send bill to cashier", the existing handoff.
- Free, reserved and occupied tables follow the POS rules (an occupied table continues its open bill). Tables being
  cleaned or out of service cannot be chosen, and the server refuses an order for an out-of-service table.
- UPI and card only. The buttons are the methods the connected gateway supports. The bill turns to paid when the order
  itself is `PAID` on the server. Without a gateway the screen says so and links to the same bill in the POS.
- One order per send: the screen ignores the second tap, and `requestId` on `POST /orders` makes the server return the
  first order when the same request arrives twice.

## Website pages

`app/(website)/`: Home, `/our-menu`, `/about`, `/contact`, `/order-online`, `/account/*`. All of them render inside
`components/website/site-layout.tsx`. Content comes only from the Restaurant Profile and the menu; a missing address,
phone, story or photo shows "will be published soon" (the homepage leaves the section out), never an invented value. The look (colours, type) is scoped to
`.site` in `globals.css`, so staff screens keep their theme. Public pages are indexable, account and ordering pages are
not. Texts are in English, Spanish, French, Italian and Portuguese; the other guest languages show English for now.

### Light and dark theme

- One choice for every customer page (website, takeaway, table QR, booking, bill, tracking, payment), kept in this
  browser's `localStorage` under `restaurant-site-theme`. A first visit is light, whatever the device setting is.
- `SITE_PATHS` in `lib/themes.ts` lists the customer pages. A new customer page needs its path there and `SiteTheme`
  in its layout. The inline script in `app/layout.tsx` sets the theme before the first paint, so nothing flashes.
- The colours are the `.site` tokens in `globals.css`. The staff app and the kiosk keep their own theme in the same tab.

### Allergens on customer pages

`CustomerAllergens` is the only thing guests see: `Contains: ...` with the declared allergens and a small line on whom
they may affect. A dish with nothing declared shows nothing at all. "None declared" and "not known" stay different in
the data (`guestAllergens` returns an empty list or `null`) and on staff screens, which keep `AllergenSummary`.

### Prices

Guests see prices before GST; the basket shows the subtotal before tax, and the checkout, order page, table bill and
bill link list CGST and SGST (or IGST) per rate. See [RESTROFLOW_GST.md](../RESTROFLOW_GST.md#prices-guests-see).

## Customer accounts

- `customer_accounts` (one per person, linked to one existing `customers` row) and `customer_sessions`. Migration
  `20261222190000_customer_accounts` only adds tables and a nullable `orders.customerAccountId`.
- Separate from staff in every way: own table, own cookie (`restroflow_customer`, httpOnly) and an opaque random token,
  stored hashed. It is not a staff token, carries no role, and passes no staff guard. Both can be signed in at once.
- bcrypt passwords, sign-in limits per address and per account, the same answer for a wrong name and a wrong password.
  Changing the mobile number, email or password needs the current password; a password change signs out other browsers.
- Orders belong to an account only through `customerAccountId`, set on the server from the session. A phone number is
  not verified, so it never gives access to anything and is never matched to earlier orders.
- Password reset is by email and needs SMTP (Settings). Without it the page asks the customer to call.

## Ordering online

| | Takeaway | Dine-in |
|---|---|---|
| Start | `/order-online` → sign in → `/takeaway` | `/order-online` → sign in → scan the table's QR code |
| Proof of the table | none needed | the table's live pass (staff open the table; see TABLE_SESSION_ARCHITECTURE.md) |
| Pay | UPI or card on the provider's page | the same; no cash for a signed-in customer |
| Follow, retry payment | `/account/orders/<id>` | `/account/orders/<id>` |

- The website never offers a list of tables and the API accepts no table id from a customer.
- Prices, tax and totals are computed on the server. The order is held and reaches the kitchen only after the payment
  is confirmed by the provider (webhook, return page or the check every minute). The return address proves nothing.
- One order per attempt (idempotency key) and one open payment page per order: asking again returns the same page, and
  choosing the other method closes the first page before opening a new one.
- A takeaway nobody paid within 30 minutes is cancelled by the server and its payment page closed.
- Without a connected gateway the earlier guest takeaway (pay at pickup, no account) stays available.
- Test mode: a sandbox payment is shown as a test and does not mark an order as paid, unless the server is a demo with
  `SETTLE_TEST_PAYMENTS=true` (off by default, see [PAYMENT-GATEWAYS.md](../PAYMENT-GATEWAYS.md)).

## Tests

`test/customer-accounts.e2e-spec.ts` (`CUSTOMER_ACCOUNTS_E2E=1`), `test/customer-orders.e2e-spec.ts`
(`CUSTOMER_ORDERS_E2E=1`, uses a stand-in payment provider inside the test), `test/order-flow.e2e-spec.ts`,
and `apps/web/e2e/restaurant-website.mjs` for the pages in a browser. Theme rules: `apps/web/lib/themes.test.ts`;
allergen lines: `apps/web/lib/guest-allergens.test.ts` and `apps/web/e2e/allergens.mjs`.
