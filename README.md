# RestroFlow

A system for running one restaurant: staff, menu, tables, orders, kitchen, billing and the restaurant's own website.

By Harsh Pant. The code on this branch is its own; its screens and functions follow the branch `feature/restroflow-development`. Its history was joined to this one on 27 December 2026, without its files. Never bring its files or code over. Read [how it was made](docs/how-it-was-made.md) before you work on it.

**Ready now:** staff accounts, roles and audit log ([stage 0](docs/stage-0.md)); menu, tables, orders, kitchen and the QR menu ([stage 1](docs/stage-1.md)); GST bills, payments, discounts, refunds, till, day closing, reports and backups ([stage 2](docs/stage-2.md)); the restaurant's website, bookings, takeaway, table ordering and online payment ([stage 3](docs/stage-3.md)); set meals, courses, kitchen stations, split bills, floor plans, a waiting list, stock, recipes, buying, expenses, reports, working times, wages, and customers with points, coupons and gift cards ([stage 4](docs/stage-4.md)). Backups to storage outside, a code app and PINs for sign-in, booking deposits, UPI codes, a customer screen, receipt printers, a kiosk, scanning, table buzzers, allergen versions, equipment, documents, notes, table tags, connections for other software and delivery apps, 20 languages for guests, English and Hindi for the staff, the app on phones, and selling without a connection ([stage 5](docs/stage-5.md)). Since 25 December 2026 all screens follow the branch `feature/restroflow-development`: what was compared for every module and role, and what still differs, is in [docs/parity.md](docs/parity.md). The stage pages tell how things were before that. The rules behind it all are in [docs/rules.md](docs/rules.md).

## Run it

You need Docker. Use a new folder, so nothing mixes with the older system:

```sh
git clone --single-branch --branch restroflow https://github.com/harshpant110/BBAT104_TQM_AU_24_5964.git restroflow-new
cd restroflow-new
cp .env.example .env        # then fill in SECRET_KEY and POSTGRES_PASSWORD
docker compose up --build --detach --wait
docker compose logs app     # shows the setup token
```

Open <http://localhost:8000/staff/>, enter the setup token and create the Owner. Then, in this order:

1. The Owner fills in **Settings** (address, tax and GST, opening hours) and adds a Manager under **Settings, Staff**.
2. The Owner or the Manager adds the staff, and the Manager writes the **Menu** and sets up the **Tables**.
3. The Owner sets the limits for discounts and refunds under **Settings, Limits and cash rules**. Until then a cashier may take off 20 percent, and every refund needs approval.
4. The Manager and the Owner choose an approval PIN under **My account** (behind their name at the top right), so they can approve on a cashier's screen.
5. For guests: the Manager writes the **Restaurant website** and its opening hours, and the Owner decides under **Settings, Customer experience** what guests can do. Ordering at the table is on at first, once staff open the table; bookings and takeaway are off.

**To look around first**, fill the empty system with an example restaurant that has been working for three weeks, right after the start and before you type in anything of your own:

```sh
docker compose exec app python manage.py fill_demo
```

It asks for a password for `owner` and all the staff. It cannot be taken out again, so real work starts with a new database. On a later day, `fill_demo_today` adds the sales of that day, so the dashboard is not empty. What is in it: [docs/demo.md](docs/demo.md).

Guests see the website at <http://localhost:8000/>. The codes to print for the tables are under **Tables, Table cards (QR + NFC)**. The containers and database have their own name (`restroflow-scratch`), so the older system can keep running beside it.

To update: `git pull`, then the same `docker compose up` command. The database updates itself.

If the Owner forgets their password and no mail server is set, choose a new one on the server:

```sh
docker compose exec app python manage.py changepassword THE_USERNAME
```

### On a real server

Point your domain at the server, set `PUBLIC_URL=https://your-domain` in `.env` and uncomment the two lines below it. The certificate is fetched and renewed for you.

### The clock

The container `clock` does what has to happen by itself every minute: it asks the payment provider about open payments, sends booking emails, ends unpaid online orders and brings back dishes that were sold out for a while. If it stops, nothing is lost, but these things wait until it runs again. The kitchen, payments, messages, emails and copies each have a turn of their own, so a mail server that does not answer never holds up a ticket, and one item that goes wrong never stops the others. The reason is then in `docker compose logs clock`.

### The app on phones

The staff screens install as an app from your own address, without an app store. Open the address of the staff screens in the browser of the phone: on Android choose “Install app” in the menu of Chrome, on an iPhone tap Share in Safari and then “Add to Home Screen”. Whoever wants messages while the app is closed switches them on under **My account**.

Both need an `https` address, see above. The container `phones` sends the messages through the services of Google, Apple, Mozilla and Microsoft, so the server needs the internet for them. They cannot read them: each message is locked for the one phone that gets it.

The Owner blocks a lost phone under **Settings, Phones and devices**. It is signed out at once.

### When the connection breaks

The staff screens then say so, with a link to **Go on without a connection**. There a cashier sells from the menu, collects, gives money back, notes expenses and counts the till, and the kitchen moves its tickets. Everything is kept on that device and sent by itself once the server answers again. What the server refuses stays there with the reason.

- A device can do this after its person was signed in and connected on it for a few seconds. Opening the app while there is no connection needs an `https` address; without one, an open page still goes on.
- Do not clear the browser's data while something is waiting there. It exists only on that device. On an iPhone put the app on the home screen, because Safari deletes what a website stored after seven days without use.
- If the server itself stands in the restaurant, only the devices that lose the Wi-Fi are concerned. When the internet breaks, everything inside goes on as usual.

### Printers

The Owner adds receipt printers under **Settings, Printing and alerts**: on the network, by USB on the server, on a Windows computer, or by Bluetooth from a phone. The container `printing` sends the paper. Without a printer everything opens as a PDF.

- **On the network** is the simplest and the one to buy. The printer needs an address that stays the same.
- **By USB on the server** works on Linux: add `COMPOSE_FILE=compose.yaml:deploy/usb-printer.yaml` to `.env`.
- **On a Windows computer** needs a small program that is downloaded from that page and runs there. Set `PUBLIC_URL` to an address that computer can open.
- **From a phone** needs Chrome on Android and an `https` address.

### Kiosk, scanner and table buzzers

- **Kiosk.** The Owner switches it on under **Settings, Customer experience** and opens the address shown there on a tablet or a touch screen.
- **Scanner.** Any scanner that types like a keyboard and ends with Enter works as it is. Type the code of a dish into its form once.
- **Buzzers.** The Owner adds one for each table under **Settings, Buzzers**. An old phone or tablet opens the address shown there.

**Tags on tables.** A Manager adds one for a table under **Tables, Ordering mode & NFC tags** and writes the address and the keys shown there on an NTAG 424 DNA tag, with an app such as NXP TagWriter. Change all three keys, or anybody can rewrite the tag. A simple tag without keys can carry the link of the QR code instead, and is then worth as much as that code.

A device of your own sends `POST /api/buzzer/ask` with the header `X-Buzzer: its code`, waits the seconds in `ask_again`, and asks again. It rings while `ring` is true. When its button is pressed it sends `POST /api/buzzer/pressed`.

A base station inside the own network gets `POST /ring`, or the path typed behind its address, from the server with `{"buzzer", "table", "ring", "call", "seconds"}`. The header `X-Signature` is the HMAC-SHA256, in hexadecimal, of the header `X-Time`, a full stop and the body, with the code of that buzzer as the key. Any answer from 200 to 299 counts as received.

### Backup

Every day a copy of the database is put in the folder `backups`, restored into a spare database and compared with the original. Under **Settings, Backup** the Owner chooses when and how many, makes one now, downloads one, puts one back, and sends every new copy to storage outside this computer (Amazon S3, Cloudflare R2, Backblaze B2 and others that speak the S3 language). Do set that up, and keep `.env` somewhere safe too.

A copy from elsewhere, for example after moving to a new computer, goes into the folder `backups` and then shows up on that screen. A copy from an older version is brought up to date within a minute; one from a newer version is refused.

The same without the screens:

```sh
docker compose exec backup bash /backup.sh once      # make a copy now
ls backups
docker compose stop app clock printing phones backup
docker compose run --rm --no-deps --entrypoint bash backup /backup.sh restore THE_FILE.dump
docker compose up --detach --wait
```

The database that a copy replaces stays on the server as `restroflow_before_` with the date. To delete one that nobody needs any more: `docker compose exec db dropdb --username restroflow THE_NAME`.

### When the Owner cannot get in

```sh
docker compose exec app python manage.py changepassword THE_USERNAME
docker compose exec app python manage.py two_step_off THE_USERNAME     # the phone with the code app is lost
```

Never run `docker compose down --volumes`: it deletes the database.

## Work on it

| Folder | What is in it |
| --- | --- |
| `server/people` | Accounts, roles, permissions, audit log |
| `server/restaurant` | Restaurant details, settings, public pages |
| `server/service` | Menu, tables, orders, kitchen |
| `server/money` | Bills, GST, payments, approvals, till, days, reports, PDFs |
| `server/books` | Expenses, petty cash, profit and loss, budgets, bank statement, journal |
| `server/staffing` | Working times, the shift plan, leave and wages |
| `server/regulars` | Customers, points, vouchers, happy hours, gift cards, store credit, messages |
| `server/reports` | Every report with its files and emails, the first page, and what the Owner is told about |
| `server/stock` | Stock items, recipes, waste, production, suppliers and buying |
| `server/guests` | Website, guest orders, bookings by guests, accounts, feedback, emails, and the clock |
| `server/devices` | Customer screens, printers and table buzzers |
| `server/office` | Equipment, documents and everybody's notes |
| `server/connections` | Keys for other software, messages to other systems, orders from delivery apps |
| `server/phones` | Phones of the staff: the app, messages on them, blocking a lost one |
| `server/offline` | What a device takes along for working without a connection, and what it brings back |
| `server/demo` | The example restaurant for `fill_demo`, `fill_demo_today` and `review_demo_allergens` |
| `web/src` | The staff app (React), and the website in `web/src/site` |
| `deploy` | Backup and restore, and a printer by USB |
| `docs` | Rules, stages, how it was made |

You need Python 3.13, Node 22 and PostgreSQL 18. `SECRET_KEY` and `POSTGRES_PASSWORD` must be set in the environment.

```sh
cd server && pip install -r requirements.txt && python manage.py migrate && python manage.py runserver
cd web && npm ci && npm run dev               # http://localhost:5173/staff/
```

Every push runs these checks:

```sh
cd server && python manage.py test            # rules, permissions, security
cd web && npm run build && npm run e2e        # setup, a full service, and guests, in a real browser
python scripts/check_licences.py              # refuses GPL, AGPL and unknown licences
```

A new API call must be added to the lists in `server/people/tests/test_gates.py`. The tests fail until someone has written down who may use it.
