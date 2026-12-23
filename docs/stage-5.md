# Stage 5: extras

What the older system offers beyond the requirement tracker. The numbers are those of the comparison of 23 December 2026.

## Safer running

"Walkthrough" is `web/e2e/safety.spec.ts`. The server tests are in `server/people/tests/test_doors.py` and `server/restaurant/test_backups.py`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| A1 PIN sign-in | Tap a name, type a PIN, on shared devices only; waits that double | `PinTests`, walkthrough |
| A2 two-step sign-in | Any authenticator app; reset by a Manager or the Owner | `CodeTests` (the values printed in RFC 6238), `TwoStepTests`, walkthrough |
| A4 backups | When, how many, one now, the list, download, putting back after a typed word and the password | `ScreenTests`, `OneCopyTests`, walkthrough; made, restored, refused and brought up to date in the real containers by hand |
| A4 outside this computer | Every new copy goes to storage that speaks the S3 language, tried before it is saved, again every hour after a problem | `SignatureTests` (Amazon's printed example), `OutsideTests`; by hand against SeaweedFS |
| A5 audit log | CSV and Excel with the filters in use, at most the newest 50,000 lines | `AuditFileTests`, walkthrough |

Not tried: the storage of Amazon, Cloudflare or Backblaze itself, because that needs an account. Copies there are not locked with a password of their own, so the bucket has to be private.

## Paying

"Walkthrough" is `web/e2e/paying.spec.ts`. The server tests are in `server/guests/tests/test_deposits.py` and `server/devices/tests/test_screens.py`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| G10 deposits for bookings | Asked for by a Manager, recorded by whoever takes payments, used on the bill or given back, with a report | `DepositTests` and the classes after it, walkthrough |
| G18 UPI code | Exact amount at the till, on the printed bill, on the guest's bill page and for a deposit | same file, walkthrough |
| G19 other prices online | More or less by per cent or by an amount, takeaway from the website only | same file, walkthrough |
| A6 customer screen | The order while it is typed, the UPI code, a thank-you, pictures and videos in between | `test_screens.py`, walkthrough |

Choices that can change:

- A deposit is never revenue. On the bill it counts as paid without money, like a gift card. Cash for a deposit goes through the till. Whether GST is due when a deposit is received is a question for the accountant.
- Staff use the deposit on the bill with one tap. It is not used by itself, and no fee is charged by itself when guests do not come.
- The code on the guest's bill page shows only when no payment provider is connected, because nobody can confirm it except the staff.
- The UPI code stays on the customer screen for three minutes when the cashier goes on with something else.

Not tried: a real UPI app scanning the code. The code follows the published `upi://pay` form and was read back by the tests.

## Kitchen and devices

"Walkthrough" is `web/e2e/devices.spec.ts` for printing and `web/e2e/kiosk.spec.ts` for the rest. The server tests are in `server/devices/tests/` and `server/guests/tests/test_kiosk.py`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| K4 direct printing | Tickets, bills and receipts on 58 or 80 mm paper: on the network, by USB on the server, on a Windows computer, by Bluetooth from a phone. Once by itself, copies marked, a test print, faults until they are solved, letters that cannot be printed, the cash drawer | `test_printing.py`, walkthrough against a pretend printer that speaks the same language |
| G23 kiosk | Dish pictures, extras, eat here or take away, a number on the screen and on paper; starts again when nobody touches it; no second order after a broken connection; the Owner hears when many orders come at once | `test_kiosk.py`, walkthrough |
| F14 scanning | The code of a dish on the order screens; the code of an order on tickets and kiosk slips | `test_kiosk.py`, walkthrough with typed codes |
| K5 table buzzers | An old phone or tablet, any device that can ask a web address, or a base station that the server calls with a signed message | `test_buzzers.py` (with a pretend base station), walkthrough with a phone page |
| K7 kitchen home | Work at each station, food that waits, what runs low and what was thrown away, without prices | `test_buzzers.py`, `test_entries.py`, walkthrough |

Everything is sent as a picture. That is a little slower than letters, but the ₹ sign and every letter of our fonts come out on any printer.

**Not tried on real paper.** What was tried: a pretend network printer that answers, runs out of paper, opens its cover and breaks off; a terminal in place of the USB port; the Windows program in real PowerShell, but writing into a file, because the Windows printing system exists only on Windows; and a pretend Bluetooth printer in the browser. Print a test on each real printer before you rely on it.

Choices that can change:

- A printer on the network has to be inside the own network and listen on one of the ports 9100 to 9109, so nobody can make the server knock on other doors.
- When dishes on a printed ticket are cancelled, the kitchen screen says so, but no second slip is printed.
- The drawer opens for payments of a bill, not for cash refunds or deposits.
- At the kiosk nobody pays online. Its orders wait for staff when takeaway orders do, "Pause guest orders" closes it too, and it does not look at the opening hours.
- A guest who starts again after a broken connection may leave an unpaid order behind. Staff decline it.
- The number of a kiosk order is the number of the order itself.
- A buzzer rings for ten minutes at most. A base station has to be inside the own network, on port 80 or 8080 to 8089.

Not tried: a real scanner, a real kiosk with a touch screen, and buzzers or base stations one can buy.

## Food, machines and papers

"Walkthrough" is `web/e2e/guests.spec.ts` for allergens and `web/e2e/office.spec.ts` for the rest. The server tests are in `server/stock/tests/test_allergens.py` and `server/office/tests/`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| K9 allergen management | The restaurant's own list, statements in versions with source, proof and date, sums over recipes, confirming, what has to be looked at again | `SumTests`, `VersionTests`, `ListTests`, walkthrough; the upgrade of older declarations on a copy of an older database by hand |
| P10 equipment | Machines, services with cost and remark, overdue ones first and as an alert | `MachineTests`, walkthrough |
| P11 documents | Texts with up to 10 files, checked by their content | `DocumentTests`, walkthrough |
| M3 GST certificate | One PDF or picture up to 5 MB, for the Owner | `DocumentTests`, walkthrough |
| G14 table tags | Tap to order without a code; the first order opens the table and paying closes it; keys and address for writing the tag | `server/guests/tests/test_tags.py` (with the example its maker NXP printed in AN12196, copied, repeated, older and forged taps), walkthrough with a pretend tag |
| P12 notes | A list for each person, read and unread, written by the screens and by the clock every minute | `test_notes.py`, walkthrough |

Choices that can change:

- Guests also see "may contain", because a list that names only what is certain could be taken for complete.
- Whoever has both rights can confirm their own statement. The history shows both names.
- Set meals have no statements of their own: they are what their dishes are.
- The kitchen gets no note for every ticket, because its screen is that list.
- A table that a guest opened by a tap goes to the waiter of its section, or to whoever added the tag when nobody looks after it.

Not tried: a real NTAG 424 DNA tag. The walkthrough calculates what such a tag would send.

## Connections

"Walkthrough" is `web/e2e/connections.spec.ts`. The server tests are in `server/connections/tests/`. How to call us, and what we send, is in [connections.md](connections.md).

| Requirement | What was built | Checked by |
| --- | --- | --- |
| A9 keys | Rights, last day, shown once, replaceable, at most 20, a repeated order or booking counts once, prices only from the menu | `KeyTests`, walkthrough |
| A9 messages | Four events, signatures by the Standard Webhooks rules, new tries, history, test, alert | `ToldTests` against a real https server with its own certificate, `AddressTests` and `InsideTests` for addresses that must be refused, walkthrough |
| A10 delivery apps | Signed orders, yes or no by staff, orders that could not be taken, GST paid by the app | `AppTests`, walkthrough with a pretend app |

Choices that can change:

- The Owner decides who gets a key that may see names, although the Owner's own screens never show them. The audit log keeps every key.
- An order from an app is paid here with the method "Other" when the app settles, because the guest never pays the restaurant.
- The bill of an app order still gets a number of our own series, so the books are complete, but it is called a bill, not a tax invoice. Ask your accountant how to report these sales; the GST Council's circular 167/23/2021 says how for the app and the restaurant.

Not tried: a real account of Zomato or Swiggy. Both open their systems only to partners they choose, and each writes orders in its own form, so a program in between has to turn them into ours.

## Languages

"Walkthrough" is `web/e2e/languages.spec.ts`.

| Requirement | What was built | Checked by |
| --- | --- | --- |
| G5 guest languages | English, Hindi, Marathi, Bengali, Telugu, Tamil, Urdu, Arabic, Chinese, Indonesian, Japanese, Korean, Vietnamese, Turkish, Russian, German, French, Spanish, Italian and Portuguese on the website, at the table, on the kiosk, the customer screen and the buzzer page | `web/scripts/check-words.mjs` finds missing and unused texts on every push; the walkthrough opens seven pages in each language on a phone, orders in Hindi with refusals from the server, and looks at Arabic from right to left |
| A3 staff languages | English and Hindi. Each person chooses under My account and gets it on every device; the sign-in page has its own choice for the device. Menus, forms, refusals from the server, alerts, names of rights, audit actions and reports on the screen | `web/scripts/check-words.mjs`; `restroflow/test_words.py` finds every sentence the server says; `test_everybody_chooses_the_language_of_their_own_screens`; the walkthrough opens every screen of every role in Hindi, on phones too |

The words are in `web/src/site/words`, one file for each language, with the English text as the key. To add a language, write its file (`node scripts/check-words.mjs --list` in `web` prints all texts) and put its name into `web/src/site/language.ts`. A phone loads only the file it needs.

For the staff the words are in `web/src/words`, in the same way: `node scripts/check-words.mjs --staff` prints what is still needed for one more language, and its name goes into `web/src/language.ts` and into `Language` in `server/people/models.py`. When the server gets a new sentence, `python restroflow/test_words.py > ../web/scripts/staff-texts.json` in `server` writes the list again.

Choices that can change:

- The staff screens speak English and Hindi. Spanish, French, Italian and Portuguese for the staff were left out, because the restaurant is in India.
- Files that are downloaded or printed, such as reports, payslips and bills, and all emails stay in English, for the accountant and the tax office.
- The website text that the restaurant writes itself, such as its story, exists once, in the language it was written in.

Claude wrote the translations and no native speaker has read them yet. Ask somebody who speaks the language to look at the ones you need most, above all the names of the allergens.
