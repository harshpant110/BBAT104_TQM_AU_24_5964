# Connecting other software

Everything here is set up by the Owner under **Settings, Connections**. All money is in paise, before GST unless it says otherwise. All times carry their zone.

## Calling us with a key

Send the key with every call: `Authorization: Bearer rf_…`. A key does only what the Owner allowed, until its last day, and makes at most 120 calls a minute. A refused call answers with `{"code", "message", "fields"}`.

| Call | Right | What it does |
| --- | --- | --- |
| `GET /api/connect/menu` | Read the menu | What guests can have now, with options, codes and the prices for takeaway |
| `GET /api/connect/orders?day=2026-12-24&after=0` | Read orders | The orders of one working day, 100 at a time. `after` is the last id you have |
| `GET /api/connect/orders/{id}` | Read orders | One order. With the right to see names it holds `name` and `phone` |
| `POST /api/connect/orders` | Make orders | A takeaway order, paid at the counter |
| `GET /api/connect/booking-times?day=2026-12-24&guests=4` | Make bookings | The times that are free |
| `POST /api/connect/bookings` | Make bookings | `{"number", "starts_at", "guests", "name", "phone", "email", "note"}` |
| `GET /api/connect/letters/{id}` | Send messages to customers | The text of a list made under Messages to customers, and who gets it, with names and phone numbers. Whoever said no since then is not in it |

An order:

```json
{
  "number": "A-1043",
  "items": [{"code": "D1", "quantity": 2, "options": [12], "note": "less spicy"}, {"dish_id": 7, "half": true}],
  "name": "Asha",
  "phone": "+91 98765 43210",
  "note": "Ring when it is ready"
}
```

- `number` is your own number for it. Sent again, it is the same order, so repeat a call whenever you got no answer.
- A dish goes by its `dish_id` or by the `code` it has in our menu. `options` and `picks` (the dishes chosen for a set meal) are ids from the menu.
- Prices are ours. Any price you send is ignored.
- When one dish is unknown, sold out, or the restaurant is closed or paused, nothing is ordered.

## Messages from us

We send `POST` with JSON to your https address within a minute after something happened: `order_made`, `order_paid`, `order_cancelled`, `booking_made` or `letter_made`.

```json
{"id": "5b0f…", "event": "order_paid", "at": "2026-12-24T13:05:11+05:30", "order": {"id": 812, "stage": "collected", "total": 25200, "is_paid": true}}
```

There are no names or phone numbers in it. Ask for the order with a key if you need them. `letter_made` says that a list for SMS or WhatsApp is there, with its text and how many people are on it; a program with the right key then gets the people and sends the messages.

Any answer from 200 to 299 within five seconds counts as received. We do not follow redirects. After a failure we try again after 1, 5, 30, 120 and 720 minutes with the same `id`, so a message can come twice: keep the ids you have seen.

Check the signature before you believe a message. It follows the [Standard Webhooks](https://www.standardwebhooks.com) rules, for which many languages have a library. The header `webhook-signature` holds `v1,` and the base64 of the HMAC-SHA256 over `webhook-id.webhook-timestamp.body`, with the part of the secret after `whsec_`, decoded from base64, as the key.

## Orders from a delivery app

Send the same order as above to the address shown for the app, `POST /api/orders-from/{code}`, signed in the same way with the secret of the app and at most five minutes old. No key is needed.

It answers `{"order", "number", "status"}`. The order then waits until somebody accepts or declines it; to learn which, ask with a key or take our messages. An order we could not take answers 4xx with the reason, and the restaurant sees it too.
