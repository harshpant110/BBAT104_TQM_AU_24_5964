# Stage 1: menu, tables, orders and kitchen

94 requirements from the tracker. "Walkthrough" is the browser test `web/e2e/service.spec.ts`; the other names are server tests in `server/service/tests` and `server/people/tests`. `GateTests` checks every API call against a list of who may use it.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| **Manager: overview** | | |
| MGR-001 to MGR-004 today, orders, tables, kitchen | Today screen, live | `test_the_overview`, walkthrough |
| MGR-019, MGR-020, MGR-026, MGR-029 all orders, search, status, takeaways | Orders screen: by status, waiter, table, dates, number or guest | `test_search_and_filters`, walkthrough |
| **Manager: menu and tables** | | |
| MGR-011 categories and dishes | Menu screen: order of categories and dishes, price, description, food type, photo | `test_the_manager_builds_the_menu`, `test_photos_are_redrawn_and_broken_files_refused`, walkthrough |
| MGR-012 options | Groups such as "Portion", with how many to choose and extra prices | `test_options_and_sold_out_dishes_are_checked_by_the_server`, walkthrough |
| MGR-013, CHF-016 sold out | Sold out screen for Manager and kitchen. Every menu shows it within seconds, and the server refuses the dish | `test_options_and_sold_out_dishes_are_checked_by_the_server`, walkthrough |
| MGR-016, MGR-027 tables, blocking | Table setup with seats and section; block with a reason | `test_tables`, `test_which_tables_can_be_opened`, walkthrough |
| MGR-036 waiters to tables | Several tables at once | `test_tables`, walkthrough |
| **Manager: orders** | | |
| MGR-021 for a waiter | Choose the waiter when opening an order | `test_a_manager_opens_orders_for_a_waiter_and_moves_tables` |
| MGR-022, MGR-023 change, cancel | Add or cancel dishes, cancel an order; always with a reason once the kitchen has it | `test_cancelling` |
| MGR-025, WTR-041, WTR-042 another waiter | The first waiter loses the order at once; written to the audit log | `test_a_reassigned_order_leaves_the_first_waiter_at_once` |
| MGR-028 another table | Move an open order to a free table | `test_a_manager_opens_orders_for_a_waiter_and_moves_tables` |
| **Waiter** | | |
| WTR-001, WTR-010 to WTR-013 tables | Tables screen: own tables, free, busy, blocked | `test_which_tables_can_be_opened`, walkthrough |
| WTR-002 to WTR-005 own orders | Orders screen: open, completed, what is ready to serve | `test_waiters_see_only_their_own_orders`, walkthrough |
| WTR-016, WTR-017 new order, guests | Tap a free table, enter the number of guests | `test_an_order_from_table_to_plate`, walkthrough |
| WTR-018 to WTR-023 choosing dishes | Category bar, search, photos, quantity, options, note for the kitchen | `test_options_and_sold_out_dishes_are_checked_by_the_server`, walkthrough |
| WTR-024 to WTR-026 send, KOT, more dishes | Each sending makes one numbered ticket, also after a double tap or a lost connection | `test_a_double_tap_opens_one_order_and_sends_one_ticket`, `test_at_the_same_time`, walkthrough |
| WTR-027 to WTR-029 progress, ready, served | Live status of every dish, a note with sound when food is ready, mark served | `test_an_order_from_table_to_plate`, walkthrough |
| WTR-031 cancel before sending | Take dishes out of the unsent list; cancel an empty order | `test_cancelling`, walkthrough |
| WTR-040, WTR-055 only own orders | Other orders answer "not found" | `test_waiters_see_only_their_own_orders` |
| **Kitchen** | | |
| CHF-001 to CHF-004, CHF-006, CHF-009 tickets | Kitchen screen with New, Cooking, Ready, and the number of plates to make | `test_an_order_from_table_to_plate`, walkthrough |
| CHF-005, CHF-007 time, late | Minutes on every ticket; red and "Late" above the Manager's target | Walkthrough |
| CHF-008 priority | The waiter marks it; it goes to the front | Walkthrough |
| CHF-010 new ticket alert | Sound and a new slip within about 2 seconds | Walkthrough (slip; the sound itself was not heard by a person yet) |
| CHF-011 to CHF-015, CHF-019 accept, cook, ready | For a ticket or a single dish, with options and notes | `test_an_order_from_table_to_plate`, walkthrough |
| CHF-022, CHF-052 printed KOT | 80 mm slip: dishes, quantities, notes and table, no prices | `test_an_order_from_table_to_plate`; the slip was looked at by eye |
| **Guests** | | |
| CUS-001 to CUS-006, CUS-009, CUS-010 menu by QR code | Public menu without sign-in: dishes, prices, sold out, GST, service charge, hours, address. QR code to print | `test_the_public_menu_shows_taxes_hours_and_nothing_internal`, walkthrough |
| CUS-048 to CUS-053 what guests cannot see | The public pages hold nothing internal, and every API call needs a staff sign-in | same test, `test_signed_out_people_reach_nothing` |
| **What roles cannot do** | | |
| OWN-040, OWN-042, OWN-043 Owner | Looks only, no guest names. Emergency access lends named permissions for up to 4 hours | `test_the_owner_only_watches_until_emergency_access`, `test_emergency_access_ends_by_itself`, walkthrough |
| WTR-053, WTR-054, WTR-058 waiter; CHF-046 to CHF-051 kitchen | No call for these opens for them | `test_each_role_reaches_only_what_it_was_granted`, `test_waiters_and_the_kitchen_reach_no_money` |
| **Everyone** | | |
| ALL-012 live updates | Every change reaches the other screens within about 2 seconds | `test_every_change_moves_the_pulse`, walkthrough |
| ALL-014 notes in the app | Orders, bills, approvals and answers, each with a link | Walkthrough |

## Good to know

- Screens ask the server once a second whether anything changed. On a year of data with 14 people working at once, orders reached the kitchen screen in 1.3 seconds at most.
- Notes and sounds work while the app is open. There are no notifications on a closed phone.
- Allergens, stock and guests ordering by QR code come in later stages.
- The printed slip opens as a PDF. Choose the receipt printer in the browser's print window.
