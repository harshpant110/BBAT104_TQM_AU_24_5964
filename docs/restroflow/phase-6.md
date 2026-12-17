# Phase 6: Customer ordering and dine-in guest experience

Status: baseline and plan (2026-12-17). The implementation report is added below as each step lands.

Dependency paths were traced with targeted `grep` and reading. Graphify is not installed in this environment (no CLI, no plugin).

## 1. Baseline: what already exists (upstream OrderRestro, verified in code)

| Area | Where | What it does |
|---|---|---|
| Table QR menu | `GET v1/public/menu/:qrToken`, `public-menu.service.ts` | Resolves the table by its opaque `qrToken` (rotatable by staff). Returns only public menu data: active categories and items shown on the website, photos, prices, tax rate, veg/vegan/spice, allergens, modifiers, combos, pause state, currency, tax mode, service charge. No cost, staff or admin data. |
| Guest table session | `table-sessions.service.ts`, `TableSession` + `TableSessionGrant` | `requireTableSession` defaults to **true**. Staff open a session when seating (1 to 12 h expiry). The first phone that scans gets a device-bound grant (hashed IP, user-agent, device id). Other phones join with the staff code or the rotating join QR. The grant is stored only as a hash and dies when the session closes, expires, or the bill is settled. Failed attempts lock out. |
| Dine-in ordering | `POST v1/public/menu/:qrToken/order` | Throttled at 10 per minute, idempotency key (`publicOrderKey`). Prices, tax and modifier limits are computed on the server by `OrdersService`. Only available items are accepted. Orders are created as `QR_ORDER` on the table and merged into the open table order for the same guest. They go through the normal KOT/KDS path. An optional acceptance gate (waiter confirmation) exists. |
| Order tracking | `GET v1/public/menu/:qrToken/status` | Shows a guest line (SENT, NEW, PREPARING, READY, SERVED), items and total. A phone without a session grant sees only the status, not the bill. No KOT internals. |
| Waiter call / bill request | `POST v1/public/menu/:qrToken/request` | Throttled at 6 per minute. One open request per type per table. Emits a realtime event and notifies `tables.manage` holders. |
| Online pay | `pay-online`, gateway webhooks | Payment is marked only by a signature-checked gateway webhook, never by the client. It works only when a gateway is configured. |
| Bill link, delivery tracking | `v1/public/bill/:token`, `v1/public/track/:token` | Signed, expiring tokens. Tracking covers **delivery orders only**. |
| Kiosk | `v1/public/kiosk/:token` | Anonymous counter ordering, but only from a staff-provisioned kiosk device token. |
| Reservations | `ReservationsService.create(…, {fromWebsite})`; `v1/public/reservations/:token` (+cancel) | Online booking with capacity check, auto-confirm option, idempotency key and an emailed manage/cancel link. **Creation is reachable only through the API-key Integration API**, not from our own website. |
| Takeaway (external sites) | `POST v1/integrations/locations/:branchId/orders` | Server-priced online order with `requireAcceptance` and an idempotency key. **Needs a server-side API key**, so it is not usable from the browser. |
| Public website | `/` (`components/website`) | Built in phase 3. The Reservations and Takeaway cards only show a phone number. |

## 2. Missing

1. **Guest takeaway from our own website.** There is no anonymous takeaway page or public endpoint, and no takeaway status page (tracking covers delivery only). (DIN-017 to DIN-020, CUS-025 to CUS-030)
2. **Booking from our own website.** No public create endpoint and no booking form; slot availability is not exposed. (CUS-015 to CUS-021)
3. **Registered customer accounts do not exist.** `Customer` has no login, so booking history, own orders and profile have nothing to hang on. (CUS-023, CUS-032, CUS-044 to CUS-046) This needs a decision; see section 5.
4. **Guest request routing.** QR waiter calls and bill requests notify only `tables.manage` (managers), not the waiter assigned to the table. (DIN-012, DIN-013)
5. Menu search and veg filter on the public menu. (CUS-007)
6. Evidence: the tracker rows are still Not Started although most of the QR flow works. The rows need e2e proof before they are marked Done.

## 3. Relevant tracker IDs

- Dine-in Guest: DIN-001 to DIN-026.
- Customer: CUS-007, CUS-009 to CUS-039, CUS-044 to CUS-054.
- Common: ALL-009, ALL-012 and ALL-013 (partial evidence).

## 4. Security notes from the baseline

- The static printed QR alone can place orders only if an Owner turns `requireTableSession` off. The default (on) needs a live staff-opened session plus a device-bound grant. This stays as it is; the setting is documented as a risk.
- QR and external orders are attributed (`createdById`) to the table's assigned waiter, or else to the first branch user. This is upstream behaviour; the audit shows the channel. Not changed.
- Guest takeaway is a new anonymous write path. It must be throttled, idempotent, server-priced, honour `customerOrderingPaused`, go through acceptance (staff confirm), and return only a signed status token.

## 5. Decision needed: customer accounts

There is no customer login today, so registered-customer features (booking history, own orders, profile) need a new, separate customer sign-in. Recommended: **email one-time code** (no customer passwords to store). It uses the existing SMTP email service, issues a customer-only token that can never satisfy a staff permission check, and is unavailable until SMTP is configured. Guest checkout and booking never require it.

## 6. Sequence

1. **QR foundation**: e2e proof of valid, invalid, expired, closed and cross-table tokens and two guests on one session. Route guest requests to the assigned waiter.
2. **Dine-in ordering**: e2e proof of availability, modifiers, instructions, duplicates, KOT, the acceptance gate and status. Fix gaps only.
3. **Guest service**: waiter call and bill request routing, running-bill maths, isolation.
4. **Takeaway**: public takeaway endpoint and page, signed status page, website card links to it.
5. **Customers**: public booking (availability, create, cancel), then customer accounts per the decision in section 5.
