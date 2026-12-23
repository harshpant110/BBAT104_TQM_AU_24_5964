# Stage 3: website, bookings, takeaway, table ordering and online payment

53 requirements from the tracker, plus the guest features the older app had (G1 to G22 of the behaviour list). "Walkthrough" is the browser test `web/e2e/guests.spec.ts`; the other names are server tests in `server/guests/tests`. `GateTests` checks every API call against a list of who may use it.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| **Website** | | |
| G1 pages, words and photos | Home, menu, booking, takeaway, contact. Owner and Manager write it; name, address and logo rights stay with the Owner. Empty parts do not show | `RestaurantTests`, `SitePhotoTests`, walkthrough |
| G2 opening hours, special days, closures | A closure wins over a special day, which wins over the week | `test_opening_hours_special_days_and_closures`, `test_times_follow_the_opening_hours` |
| CUS-007, CUS-008, G3 menu | Search, veg only, photos, options, vegan, spice, hours and seasons | `test_the_menu_guests_get`, walkthrough |
| G4, K9 allergens | Guests see what the kitchen declared, nothing else | `test_allergens_reach_the_guest_and_only_the_kitchen_declares_them` |
| G6 dark and light | Dark first, remembered per device, apart from the staff app | walkthrough |
| CUS-054 limits against abuse | Public calls are counted per address and device | `test_too_much_at_once`, `test_too_many_bookings_from_one_address_have_to_wait` |
| **Bookings** | | |
| CUS-015 to CUS-022 book, see and cancel | Half-hour times, an hour free before and after, private link | `OnlineBookingTests`, walkthrough |
| CUS-023, CUS-024 history and reminder | In the account; one email at once and one before the visit | `test_a_customer_sees_their_own_things_only`, `BookingMailTests` |
| MGR-007, WTR-007, WTR-034 to WTR-039 staff | Bookings screen. Waiters see time, guests and state for their tables, without names or phones | `StaffBookingTests`, walkthrough |
| **Ordering at the table** | | |
| CUS-011 to CUS-014, CUS-026 to CUS-028, CUS-044 | Staff open the table. The first phone walks in, others need the code. Call the waiter, ask for the bill | `JoinTests`, `TableOrderTests`, walkthrough |
| CHF-020 guests' tickets in the kitchen | Same kitchen screen. The Owner can let staff look first | `test_the_owner_can_let_the_waiter_look_first` |
| **Takeaway and paying** | | |
| CUS-025, CUS-029 to CUS-033 | Order, follow, cancel until the kitchen accepts, order again from the account | `TakeawayTests`, walkthrough |
| CUS-034 to CUS-039 bill, payment, refunds | Bill on the phone, UPI or card, PDF, refund state | `PaymentTests`, walkthrough |
| CSH-032, OWN-005 online money | Online payments screen with the ones that need a look; own line in every report | `test_money_that_does_not_fit_waits_for_staff`, `test_refunds_go_back_the_way_they_came` |
| G16 providers | Razorpay, Cashfree and Stripe. Keys are stored locked. Real money needs a typed confirmation | `ProviderTests` |
| G17 pause | One switch stops all guest orders | `test_a_break_for_the_kitchen` |
| **Account and feedback** | | |
| CUS-045 to CUS-047 | Optional account with password, reset by email, deletion | `AccountTests` |
| CUS-040 to CUS-043, MGR-031, MGR-083 | One rating per order; complaints from guests or staff, solved with an answer | `test_ratings_after_the_visit`, `IssueTests`, walkthrough |
| **At the counter** | | |
| F19 Dine-in Ordering | A free table or Takeaway, dishes, UPI or card, one tap. No cash. A waiter's order goes to the cashier | `QuickOrderTests`, walkthrough `service.spec.ts` |

## Choices that Harsh can change

- **Takeaway needs no account.** With a payment provider connected, everyone pays online first; without one, at pickup.
- **Unpaid online orders** end by themselves after 30 minutes.
- **Default rights.** Managers and cashiers handle website orders and bookings. Waiters do not, until the Owner allows it on the Roles screen.

## Before real use

- No payment provider was tried with a real account. The rules for Razorpay, Cashfree and Stripe were built from their documents and tested against a stand-in. Make one small real payment and one refund before you announce it.
- Emails need a mail server in `.env`.
- Guest pages are in English for now. The other languages come with the extras.
