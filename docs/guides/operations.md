# Operations

[Documentation](../README.md) / Guides

How to keep RestroFlow running, connect devices and keep the data safe.

## The services

| Service | Task |
| --- | --- |
| `app` | Pages, calls and files |
| `db` | The PostgreSQL database |
| `clock` | Every minute: planned tickets, open payments, booking emails, dishes that come back |
| `printing` | Tickets and bills to the printers |
| `phones` | Messages to the phones of the staff |
| `backup` | Copies of the database |
| `https` | Certificate and encryption, with an own domain |

Every service starts again by itself. `docker compose ps` shows their state, and `docker compose logs clock` tells what one of them did. Each log keeps its last 50 MB. When something breaks on the server, the Owner gets a message about it, once a day for each kind of fault.

## Backup

Every day a copy of the database is put in the folder `backups`, restored into a spare database and compared with the original. Only then does it count.

Under **Settings, Administration, Backup** the Owner chooses when and how many, makes one now, downloads one or puts one back. Copies can also go to storage outside the computer: Amazon S3, Cloudflare R2, Backblaze B2 and others that speak the S3 language. Keep `.env` in a safe place too.

The same from the command line:

```sh
docker compose exec backup bash /backup.sh once      # make a copy now
ls backups
docker compose stop app clock printing phones backup
docker compose run --rm --no-deps --entrypoint bash backup /backup.sh restore THE_FILE.dump
docker compose up --detach --wait
```

The database that a copy replaces stays on the server as `restroflow_before_` with the date, until the Owner deletes it on the same page. A copy from another computer goes into the folder `backups` and then shows up on the screen.

## Printers

The Owner adds receipt printers under **Settings, Operations, Printing and alerts**. Without a printer, everything opens as a PDF.

| Way | How |
| --- | --- |
| **Network** | Give the printer a fixed address and type it in. The simplest way |
| **USB on the server** | On Linux: add `COMPOSE_FILE=compose.yaml:deploy/usb-printer.yaml` to `.env` |
| **Windows computer** | Download the small program from that page and start it there. `PUBLIC_URL` must be an address that computer can open |
| **Phone** | Chrome on Android, by Bluetooth, with an `https` address |

## Kiosk, scanner and customer screen

- **Kiosk.** Switch it on under **Settings, Restaurant, Customer experience** and open the address shown there on a tablet or touch screen.
- **Scanner.** Every scanner that types like a keyboard and ends with Enter works. Type the code of a dish into its form once.
- **Customer screen.** Add it under **Settings, Operations, Customer screen** and open its address on a second screen beside the till.

## Table buzzers

The Owner adds one for each table under **Settings, Operations, Buzzers**. An old phone or tablet opens the address shown there.

A device of your own sends `POST /api/buzzer/ask` with the header `X-Buzzer: its code`, waits the seconds in `ask_again`, and asks again. It rings while `ring` is true. When its button is pressed it sends `POST /api/buzzer/pressed`.

A base station in the own network gets `POST /ring`, or the path typed behind its address, with `{"buzzer", "table", "ring", "call", "seconds"}`. The header `X-Signature` is the HMAC-SHA256, in hexadecimal, of the header `X-Time`, a full stop and the body, with the code of that buzzer as the key. Any answer from 200 to 299 counts as received.

## Tags on tables

A Manager adds a tag for a table under **Tables, Ordering mode & NFC tags** and writes the address and the keys shown there on an NTAG 424 DNA tag, with an app such as NXP TagWriter. Change all three keys, so that nobody else can rewrite the tag. A simple tag can carry the link of the QR code instead.

## The app on phones

The staff app installs from the restaurant's own `https` address, without an app store. On Android choose **Install app** in the menu of Chrome; on an iPhone tap **Share** in Safari and then **Add to Home Screen**. Messages are switched on under **My account**. Each message is locked for the one phone that gets it.

The Owner blocks a lost phone under **Settings, Operations, Phones and devices**. It is signed out at once.

## Without a connection

The screen says when the connection is gone and offers **Go on without a connection**. A cashier can sell from the menu, collect, give money back, note expenses and count the till; the kitchen moves its tickets. Everything is kept on the device and sent by itself once the server answers.

- The device must have been signed in and connected for a few seconds before.
- Keep the browser's data while something is waiting there.
- On an iPhone, put the app on the home screen.

## When the Owner cannot get in

```sh
docker compose exec app python manage.py changepassword THE_USERNAME
docker compose exec app python manage.py two_step_off THE_USERNAME     # the phone with the code app is lost
```

## Every day, every month

| When | What |
| --- | --- |
| **Before opening** | Look at Home: alerts, bookings, sold-out dishes |
| **After closing** | Count the tills, approve them, close the day |
| **Every week** | Look at the shopping list and at late suppliers' bills |
| **Every month** | Send the GST report and the journal to the accountant, look at budgets |
| **Now and then** | Look under Backup whether the newest copy is good, and take a copy outside |
