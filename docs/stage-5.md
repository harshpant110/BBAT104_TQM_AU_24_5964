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
