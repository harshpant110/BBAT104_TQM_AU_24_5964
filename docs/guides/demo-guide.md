# Demo guide

[Documentation](../README.md) / Guides

The Saffron Table is an example restaurant that has been working for three weeks. It fills every screen, so RestroFlow can be shown from the first minute.

## Fill the example

Use an empty system, right after the [installation](installation.md):

```sh
docker compose exec app python manage.py fill_demo              # three weeks of work
docker compose exec app python manage.py assign_menu_photos     # photos of all 60 dishes
```

`fill_demo` asks for a password, which `owner` and all the staff get. It works only in an empty system, so real data is never touched. Real work starts with a new database.

| In the example | |
| --- | ---: |
| Dishes, with recipes, photos and reviewed allergens | 60 |
| Tables | 14 |
| Orders | about 400 |
| Bills | about 380 |
| Stock items | 45 |
| Bookings | 36 |

On a later day, add the sales of that day before you show the system:

```sh
docker compose exec app python manage.py fill_demo_today
```

It adds only what has happened up to now, and running it again adds nothing twice.

## Who is who

The usernames are under **Settings, People, Staff**. There is an Owner, a Manager, a Cashier, a Waiter, a Chef and a member of the kitchen staff. Open one browser tab for each: every tab has its own sign-in.

## A demonstration in ten minutes

| Step | Role | Show |
| :---: | --- | --- |
| **1** | Guest | The website, the menu with photos and allergens, another language, a booking |
| **2** | Waiter | Four taps: **Dine-in Ordering**, table, dish, **Send to kitchen** |
| **3** | Chef | The ticket is there within a second. **Accept**, **Start preparing**, **Mark ready** |
| **4** | Cashier | Bill with a discount above the limit, sent for approval; then a payment in two parts |
| **5** | Manager | The request on **Home**, approved with a note |
| **6** | Owner | **Dashboard**, **Reports** as Excel, **Audit log** with everything that just happened |
| **7** | Anybody | Dark and light, a colour theme, search in the menu, the reservation calendar |

## Questions that may come

| Question | Where the answer is |
| --- | --- |
| Which TQM tools were used? | [Voice of the Customer](../tqm/voice-of-customer.md), [SIPOC](../tqm/sipoc.md), [CTQ](../tqm/ctq.md), [FMEA](../tqm/fmea.md), [Pareto](../tqm/pareto.md), [fishbone](../tqm/fishbone.md), [PDCA](../tqm/pdca.md) |
| How is quality goal Q03 met? | [User interface and Q03](../design/user-interface.md) |
| How do you know that the bills are right? | [Test report](../testing/test-report.md) |
| What stops a dishonest cashier? | [Roles and permissions](../design/roles-and-permissions.md), [approval flow](../design/process-flowcharts.md#5-discount-and-refund-approval) |
| What happens when the internet breaks? | [Work without a connection](../design/process-flowcharts.md#11-work-without-a-connection) |

The people, phone numbers, sales and allergen records of the example are invented.
