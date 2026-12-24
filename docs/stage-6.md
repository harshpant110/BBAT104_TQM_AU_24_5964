# Stage 6: the same screens

On 24 December 2026 somebody who may read the older system compared all its screens with the ones here, for every role: 42 for the staff and 11 for guests. The result was a list, in plain words and without code, of 70 things that were less here. This page says what became of each. The numbers are those of that list.

"The same" means what a person can see and do. The look is our own.

## Orders and bills

Checked by `server/service/tests`, `server/money/tests` and the walkthroughs `service`, `staff`, `floor` and `money`.

| No. | What was built |
| --- | --- |
| 1, 2 | The sums on paper or on the guest's phone before the bill is issued, and a second order at the same table after that |
| 3 | The Manager takes payments and works on the kitchen screen, unless the Owner takes that right away |
| 4 | Not needed any more: with 1 and 2 nobody issues a bill too early. Cancelling an issued one still needs a Manager |
| 7, 8, 9 | Call and WhatsApp with a message ready, reasons and discounts to tap |
| 10, 11, 21 | Tables with the amount, the last activity and who opened it; search, filters and sorting; one more round, the bill, joining, the QR code and the waiter from the table itself |
| 15, 16, 17 | Kind of order as a filter and a column, the PDF of a bill in its row, payments recorded under Money owed |
| 32, 66 | How busy the kitchen is, and today's cost of a dish, while an order is taken |
| 33 | Legal name and state of a firm on its bill. The tax stays CGST and SGST, because a restaurant service is supplied where it is performed (section 12(4) of the IGST Act) |
| 41 | An approver without a PIN types their password |

## First pages

| No. | What was built |
| --- | --- |
| 5, 6 | "Today" for the Cashier and for the Waiter, with their figures, lists, buttons and the clock |
| 22, 23 | Lists with names for the Manager; money owed, profit, GST and refunds of a chosen time, tills and the latest activity for the Owner |
| 27 | Late tickets, dishes on and off sale, and the clock on "Kitchen today" |

## Kitchen and bookings

| No. | What was built |
| --- | --- |
| 12, 14 | Put a ticket first, set it aside, mark it as served |
| 13 | Accept or decline guest orders on the kitchen screen |
| 37 | Bookings from the website or by staff, the deposit used from the booking, the month without names for the kitchen |

## Menu, stock, recipes and reports

| No. | What was built |
| --- | --- |
| 18, 19, 20, 45, 46, 47 | Search and categories while editing, sold out until a time, a menu to look at, sorting by dragging, answers chosen beforehand, set meals with a smallest and a largest number |
| 34 | Menu prices with GST inside, as one switch |
| 24, 25, 35, 36, 43, 44 | An amount corrected in its row, "ran out", the last change, the shopping list as a file, search for suppliers, the journal as a file with filters, waste that its batch has used up already |
| 26, 42 | Search and warnings, what is in stock beside each ingredient, several named recipes with versions |
| 28, 29, 30, 31 | Search, sort, all lines and printing on the screen; from a day to its bills; quick choices of days |

## Guests

| No. | What was built |
| --- | --- |
| 48, 49, 54 | The table code read with the camera, three ways to order and dishes on the first page, a line on top while closed |
| 50, 51, 52, 53 | Served dishes stay on the list, the bill to print or save, steps and a call button, an account with only an email address |
| 55 | The customer screen rings when a payment has arrived |

## Running the restaurant

| No. | What was built |
| --- | --- |
| 38 | Wages with a line for each allowance, bonus, advance or deduction |
| 39, 40 | Sign in by username, email or phone; ten recovery codes |
| 56 | A sample ticket, opening the drawer, a third paper width. There is no set of letters to choose, because a slip is printed as a picture |
| 57, 58, 59, 60 | Pictures that fill the screen, videos up to 60 MB; tags with a name, a reason when they are off, their last taps and a check of an address; name and number of a buzzer; what a phone still has to send |
| 61, 62, 63 | Messages kept to send again, or handed to another program; ratings of chosen days; the audit log as an Excel file |
| 64, 65, 68 | Copies on a day of the week or month, the team by department, a service in one tap |
| 67, 70 | A side menu that folds; the website and the staff screens in a window as large as a phone, tablet or computer |

## Not the same

- **69, languages of the staff.** English and Hindi, not Spanish, French, Italian and Portuguese.
- What was left out on purpose is in [stage 5](stage-5.md).

## Not tried

Real printers, drawers, tags and buzzers, and the camera of a real phone: the walkthrough shows it a picture of a code.

## Found on the way

- **Hindi on paper.** Kitchen tickets, bills and reports printed Hindi as empty boxes. They now come out right, on the PDF and on a receipt printer (`PaperTests.test_hindi_comes_out_joined`). Other Indian scripts do not yet.
- **A connection that hangs.** On the edge of the Wi-Fi a request can wait for minutes instead of failing, and the screen looked live all that time. After about five seconds it now says that there is no connection.
- **Many photos.** Under Menu, "Many photos" puts any number of photos on their dishes by the names of the files.
