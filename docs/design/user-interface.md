# User interface and quality goal Q03

[Documentation](../README.md) / Design

Quality goal **Q03, Improve Usability**, asks for five features: dark mode, custom themes, a dashboard overview, search filters and a calendar. All five are part of RestroFlow and work for every role.

| Feature | Where | What it does |
| --- | --- | --- |
| [Dark mode](#1-dark-mode) | Moon or sun in the top bar | Dark or light on every page, also for guests |
| [Custom themes](#2-custom-themes) | Appearance, in the menu behind the name | Five colour themes in eight looks |
| [Dashboard overview](#3-dashboard-overview) | Home and Dashboard | The day at a glance, for each role |
| [Search filters](#4-search-filters) | Lists and ordering screens | Finds an order, dish, guest or item while typing |
| [Calendar](#5-calendar) | Reservation calendar | Bookings by month, week and day |

## Principles

- **Only what the role needs.** A waiter has 8 menu entries, the kitchen staff have 5.
- **The next step stands out.** Each screen has one main button.
- **Live by itself.** Nobody reloads a page to see a new order.
- **Plain words.** Each message says what happened and what to do. Staff read English or Hindi, guests 20 languages.
- **Every size.** From a phone 390 pixels wide to a large monitor.

## 1. Dark mode

RestroFlow starts in Midnight Dark, which is calm in a dim dining room. One tap in the top bar changes to light. Text and buttons keep a contrast of at least 5.2 : 1 in every look; the accessibility standard WCAG AA asks for 4.5 : 1.

## 2. Custom themes

Five themes give eight looks: Midnight Dark, Default Light, and Ocean Blue, Emerald Green and Violet, each in light and dark. The choice belongs to the account, so it follows the person to every device.

![The eight looks](../assets/screenshots/themes.webp)

| Look | Text | Quiet text | Buttons |
| --- | ---: | ---: | ---: |
| **Midnight Dark** | 15.9 : 1 | 6.8 : 1 | 6.6 : 1 |
| **Default Light** | 16.5 : 1 | 7.2 : 1 | 14.9 : 1 |
| **Ocean Blue, light** | 16.6 : 1 | 7.0 : 1 | 5.9 : 1 |
| **Ocean Blue, dark** | 15.8 : 1 | 6.7 : 1 | 6.5 : 1 |
| **Emerald Green, light** | 15.7 : 1 | 7.1 : 1 | 5.5 : 1 |
| **Emerald Green, dark** | 16.0 : 1 | 7.1 : 1 | 7.7 : 1 |
| **Violet, light** | 16.3 : 1 | 7.1 : 1 | 5.2 : 1 |
| **Violet, dark** | 15.9 : 1 | 7.0 : 1 | 6.6 : 1 |
| **Guest website, light** | 15.7 : 1 | 6.1 : 1 | 12.9 : 1 |

Contrast against the background, worked out from the colours in `web/src/style.css`.

## 3. Dashboard overview

The dashboard shows revenue, orders, occupied tables, the kitchen queue, open payments, low stock and trends. Every figure comes from the same bills as the reports, so there is one revenue figure in the whole system.

![Dashboard](../assets/screenshots/dashboard.webp)

Each role also starts on a page of its own.

| Role | The start page shows |
| --- | --- |
| **Owner** | Revenue, profit and tax, and what needs a decision |
| **Manager** | Live orders, tables, approvals, till counts, stock alerts |
| **Cashier** | Bills that waiters sent, open bills, own till |
| **Waiter** | Own orders, dishes that are ready, guests who call |
| **Chef and kitchen staff** | Tickets waiting, preparing and late; dishes that are sold out |

![Manager workspace](../assets/screenshots/manager-workspace.webp)

## 4. Search filters

Results change while typing. The menu can be searched by name, orders by number, guest, day and type, stock by name and state, and reports by any word in them.

![Searching the menu](../assets/screenshots/menu-search.webp)

| Screen | Search | Filters |
| --- | --- | --- |
| **Point of Sale** | Dish | Category |
| **Orders** | Bill number or guest | Dates, dine-in, takeaway, online, unpaid |
| **Live tables** | Table number or name | State, floor, order of the list |
| **Inventory** | Item | In stock, low, out of stock |
| **Recipes** | Dish or ingredient | Configured, missing, stock warnings |
| **Reports** | Every column | Any dates, seven groups |
| **Audit log** | | Kind of action, dates |

## 5. Calendar

The reservation calendar shows the bookings and the number of guests for every day, and the details of the chosen one. Every role can open it and sees the details that its work needs: the kitchen sees how many guests come and when, without names.

![Reservation calendar](../assets/screenshots/reservation-calendar.webp)

## On the phone

The same screens fit a phone. Staff can install the app from the restaurant's own address, and guests need no installation at all.

![RestroFlow on phones](../assets/screenshots/phones.webp)

## Result

A waiter needs **four taps** to send a simple order: Dine-in Ordering, the table, the dish, Send to kitchen. The main screens open in half a second or less. The measurements are in the [test report](../testing/test-report.md#measured-quality), and the [fishbone diagram](../tqm/fishbone.md#2-staff-lose-time-on-the-screen) shows which causes of lost time each feature removes.
