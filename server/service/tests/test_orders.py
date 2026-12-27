"""Tables, orders and the kitchen."""

import json
import uuid

from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext

from people.models import AuditEntry, RoleGrant
from people.permissions import Role
from service.models import Order, OrderLine, Table, Ticket

from .base import ServiceTestCase


def statuses(order):
    return [line["status"] for ticket in order["tickets"] for line in ticket["lines"]]


class OrderTests(ServiceTestCase):
    def test_an_order_from_table_to_plate(self):
        order = self.open(guests=3)
        order = self.send(order, items=[
            {"dish_id": self.dal.id, "quantity": 2, "note": "less salt"},
            {"dish_id": self.lassi.id, "quantity": 1, "options": [self.large.id]},
        ])  # fmt: skip
        self.assertEqual(order["total"], 2 * 20000 + 13000)

        ticket = self.ok(self.chef, "get", "kitchen")["tickets"][0]
        self.assertEqual((ticket["number"], ticket["place"], ticket["lines"][0]["note"]), (1, "Table 1", "less salt"))
        self.assertEqual(ticket["lines"][1]["options"], ["Large"])
        self.assertNotIn("price", str(ticket))  # CHF-052
        self.assertEqual(self.ok(self.chef, "get", "alerts")["alerts"][0]["kind"], "ticket")

        self.ok(self.chef, "post", f"kitchen/lines/{ticket['lines'][0]['id']}/move", {"to": "ready"})
        self.assertEqual(self.ok(self.waiter, "get", "alerts")["alerts"][0]["text"], "Table 1: 2 × Dal")
        order = self.ok(self.waiter, "post", f"orders/{order['id']}/serve")
        self.assertEqual(statuses(order), ["served", "new"])  # only what was ready
        self.kitchen("ready")
        order = self.ok(self.waiter, "post", f"orders/{order['id']}/serve")
        self.assertEqual(statuses(order), ["served", "served"])
        self.assertEqual(self.ok(self.chef, "get", "kitchen")["tickets"], [])

        order = self.send(order, (self.roti, 4))  # more dishes on a running order
        self.assertEqual([t["number"] for t in order["tickets"]], [1, 2])

    def test_a_double_tap_opens_one_order_and_sends_one_ticket(self):
        body = {"key": str(uuid.uuid4()), "kind": "dine_in", "table_id": self.t1.id}
        first, second = (self.ok(self.waiter, "post", "orders", body) for _ in range(2))
        self.assertEqual(first["id"], second["id"])
        key = str(uuid.uuid4())
        for _ in range(2):
            self.send(first, (self.dal, 1), key=key)
        self.assertEqual((Order.objects.count(), Ticket.objects.count(), OrderLine.objects.count()), (1, 1, 1))
        self.no("try_again", self.client_for("waiter2"), "post", "orders", {**body, "table_id": self.t3.id})

    def test_which_tables_can_be_opened(self):
        body = lambda table: {"key": str(uuid.uuid4()), "kind": "dine_in", "table_id": table.id}  # noqa: E731
        self.no("not_your_table", self.waiter, "post", "orders", body(self.t2))
        self.send(self.open(table=self.t3), (self.dal, 1))  # nobody's table
        self.no("table_busy", self.client_for("waiter2"), "post", "orders", body(self.t3))
        self.ok(self.manager, "post", f"tables/{self.t1.id}/state", {"state": "blocked"})
        self.no("table_blocked", self.waiter, "post", "orders", body(self.t1))
        self.no("table_busy", self.manager, "post", f"tables/{self.t3.id}/state", {"state": "blocked"})
        self.no("no_table", self.waiter, "post", "orders", {"key": str(uuid.uuid4()), "kind": "dine_in"})
        self.ok(self.manager, "post", f"tables/{self.t1.id}/state", {"state": "free"})
        self.open()

    def test_waiters_see_only_their_own_orders(self):
        order = self.send(self.open(), (self.dal, 1))
        other = self.client_for("waiter2")
        self.assertEqual(self.ok(other, "get", "orders")["orders"], [])
        for method, path in [("get", ""), ("post", "/send"), ("post", "/serve"), ("post", "/cancel"), ("post", "/ask-bill")]:
            body = {"key": str(uuid.uuid4()), "items": self.items((self.dal, 1))} if path == "/send" else None
            self.no("not_found", other, method, f"orders/{order['id']}{path}", body)
        table = next(t for t in self.ok(other, "get", "tables")["tables"] if t["name"] == "1")
        self.assertEqual((table["state"], table["order"]), ("busy", None))
        # The cashier works on every order. Without the right to see them all, only on their own.
        self.assertEqual(self.ok(self.cashier, "get", f"orders/{order['id']}")["can_change"], True)
        self.send(order, (self.dal, 1), client=self.cashier)
        RoleGrant.objects.filter(role=Role.CASHIER, permission="watch_service").delete()
        self.no("not_found", self.cashier, "post", f"orders/{order['id']}/serve")

    def test_an_order_at_a_table_belongs_to_whoever_looks_after_it(self):
        self.t2.waiter = self.waiter2
        self.t2.save()
        order = self.open(client=self.cashier, table=self.t2)
        self.assertEqual(self.ok(self.client_for("waiter2"), "get", f"orders/{order['id']}")["is_mine"], True)

    def test_a_reassigned_order_leaves_the_first_waiter_at_once(self):
        order = self.open()
        self.ok(self.manager, "post", f"orders/{order['id']}/waiter", {"waiter_id": self.waiter2.id, "reason": "End of shift"})
        self.no("not_found", self.waiter, "get", f"orders/{order['id']}")
        self.ok(self.client_for("waiter2"), "get", f"orders/{order['id']}")
        entry = AuditEntry.objects.get(action="order_reassigned")
        self.assertEqual(entry.details["waiter"], ["Waiter Person", "Waiter Person"])
        self.no("not_a_waiter", self.manager, "post", f"orders/{order['id']}/waiter", {"waiter_id": self.staff[Role.CHEF].id, "reason": "Too busy"})

    def test_a_manager_opens_orders_for_a_waiter_and_moves_tables(self):
        order = self.open(client=self.manager, waiter_id=self.staff[Role.WAITER].id)
        self.assertEqual(self.ok(self.waiter, "get", f"orders/{order['id']}")["is_mine"], True)
        self.no("not_allowed", self.waiter, "post", "orders",
                {"key": str(uuid.uuid4()), "kind": "takeaway", "waiter_id": self.waiter2.id})  # fmt: skip
        self.open(client=self.client_for("waiter2"), table=self.t2)
        self.no("table_busy", self.manager, "post", f"orders/{order['id']}/table", {"table_id": self.t2.id})
        moved = self.ok(self.manager, "post", f"orders/{order['id']}/table", {"table_id": self.t3.id})
        self.assertEqual(moved["place"], "Table 3")
        self.open()  # table 1 is free again

    def test_cancelling(self):
        empty = self.open()
        self.assertEqual(self.ok(self.waiter, "post", f"orders/{empty['id']}/cancel")["status"], "cancelled")  # free before the KOT
        order = self.send(self.open(), (self.dal, 3), (self.roti, 2))
        self.no("already_sent", self.waiter, "post", f"orders/{order['id']}/cancel", {"reason": "Guest left"})
        dal, roti = order["tickets"][0]["lines"]
        path = f"orders/{order['id']}/cancel-dishes"
        self.no("check_fields", self.manager, "post", path, {"items": [{"line_id": dal["id"], "quantity": 1}], "reason": ""})
        self.no("too_many", self.manager, "post", path, {"items": [{"line_id": dal["id"], "quantity": 4}], "reason": "Mistake"})
        after = self.ok(self.manager, "post", path, {"items": [{"line_id": dal["id"], "quantity": 1}], "reason": "Mistake"})
        lines = after["tickets"][0]["lines"]
        self.assertEqual([(line["quantity"], line["status"]) for line in lines], [(2, "new"), (2, "new"), (1, "cancelled")])
        self.assertEqual(after["total"], 2 * 20000 + 2 * 3000)
        self.no("no_reason", self.manager, "post", f"orders/{order['id']}/cancel")
        done = self.ok(self.manager, "post", f"orders/{order['id']}/cancel", {"reason": "Guest left"})
        self.assertEqual((done["status"], done["total"]), ("cancelled", 66000))
        self.no("order_finished", self.waiter, "post", f"orders/{order['id']}/serve")

    def test_options_and_sold_out_dishes_are_checked_by_the_server(self):
        order = self.open()
        path = f"orders/{order['id']}/send"
        send = lambda **item: {"key": str(uuid.uuid4()), "items": [{"dish_id": self.lassi.id, "quantity": 1, **item}]}  # noqa: E731
        self.no("bad_options", self.waiter, "post", path, send())  # Size is required
        self.no("bad_options", self.waiter, "post", path, send(options=[self.small.id, self.large.id]))
        self.no("bad_options", self.waiter, "post", path, send(options=[self.small.id, 999]))
        self.no("bad_options", self.waiter, "post", path, send(options=[self.small.id, self.small.id]))
        self.no("check_fields", self.waiter, "post", path, send(quantity=0))
        self.ok(self.chef, "put", f"dishes/{self.lassi.id}/availability", {"is_available": False})
        self.assertIn("Lassi", self.no("sold_out", self.waiter, "post", path, send(options=[self.small.id]))["message"])
        shown = Client().get("/api/site/menu").json()["categories"][0]["dishes"]
        self.assertIn(False, [dish["is_available"] for dish in shown])
        self.ok(self.manager, "post", f"menu/dishes/{self.dal.id}/remove")
        self.no("dish_gone", self.waiter, "post", path, {"key": str(uuid.uuid4()), "items": self.items((self.dal, 1))})

    def test_old_orders_keep_their_price_and_name(self):
        order = self.send(self.open(), (self.dal, 1))
        self.dal.name, self.dal.price = "Dal Makhani", 30000
        self.dal.save()
        line = self.ok(self.waiter, "get", f"orders/{order['id']}")["tickets"][0]["lines"][0]
        self.assertEqual((line["name"], line["unit_price"]), ("Dal", 20000))

    def test_search_and_filters(self):
        mine = self.send(self.open(), (self.dal, 1))
        takeaway = self.ok(self.manager, "post", "orders", {"key": str(uuid.uuid4()), "kind": "takeaway", "guest_name": "Nila"})

        def found(**query):
            return {o["id"] for o in self.ok(self.manager, "get", "orders", query)["orders"]}

        self.assertEqual(found(), {mine["id"], takeaway["id"]})
        self.assertEqual(found(text=f"#{mine['number']}"), {mine["id"]})
        self.assertEqual(found(text="nil"), {takeaway["id"]})
        self.assertEqual(found(table=self.t1.id), {mine["id"]})
        self.assertEqual(found(waiter=self.staff[Role.WAITER].id, status="open"), {mine["id"]})
        self.assertEqual(found(until="2020-01-01"), set())
        # The Owner may watch, but never learns who the guest is
        self.assertNotIn("Nila", str(self.ok(self.owner, "get", "orders")))
        self.assertNotIn("Nila", str(self.ok(self.owner, "get", f"orders/{takeaway['id']}")))

    def test_the_overview(self):
        self.send(self.open(), (self.dal, 2))
        self.ok(self.manager, "post", f"tables/{self.t2.id}/state", {"state": "blocked"})
        today = self.ok(self.owner, "get", "today")
        self.assertEqual(today["tables"], {"blocked": 1, "busy": 1, "all": 3, "free": 1})
        self.assertEqual((today["orders"]["open"], today["kitchen"]["new"], today["kitchen"]["plates"]), (1, 1, 2))

    def test_every_change_moves_the_pulse(self):
        self.open(table=self.t3)
        before = self.ok(self.chef, "get", "pulse")["version"]
        order = self.open()
        self.send(order, (self.dal, 1))
        self.no("not_allowed", self.chef, "post", "orders", {})  # a refused change does not count
        self.assertEqual(self.ok(self.chef, "get", "pulse")["version"], before + 2)

    def test_a_screen_learns_which_tables_a_change_touched(self):
        """The screens load again only what was read from one of them, see web/src/live.tsx."""
        reads = lambda path: set(self.call(self.manager, "get", path).headers["X-Reads"].split(","))  # noqa: E731
        orders, dishes = reads("orders"), reads("menu/edit")
        before = self.ok(self.chef, "get", "pulse")["version"]
        self.assertEqual(self.ok(self.chef, "get", f"pulse?since={before}"), {"version": before, "changed": []})
        self.send(self.open(), (self.dal, 1))
        now = self.ok(self.chef, "get", f"pulse?since={before}")
        self.assertIn("service_order", now["changed"])
        self.assertIn("service_order", orders)
        self.assertFalse(dishes & set(now["changed"]), "an order loads the menu again")
        # What somebody may do shows on every screen.
        self.ok(self.manager, "put", "me/theme", {"theme": "ocean-blue", "theme_mode": "dark"})
        self.assertIn("*", self.ok(self.chef, "get", f"pulse?since={now['version']}")["changed"])

    def test_a_longer_list_asks_the_database_no_more_often(self):
        def questions():
            with CaptureQueriesContext(connection) as asked:
                self.ok(self.manager, "get", "orders")
                self.ok(self.manager, "get", "tables")
            return len(asked)

        self.send(self.open(), (self.dal, 1), (self.roti, 1))
        few = questions()
        self.send(self.open(table=self.t3), (self.dal, 1), (self.roti, 2))
        self.assertEqual(questions(), few)


class RestrictionTests(ServiceTestCase):
    def test_the_owner_only_watches_until_emergency_access(self):
        body = {"key": str(uuid.uuid4()), "kind": "dine_in", "table_id": self.t3.id}
        self.no("not_allowed", self.owner, "post", "orders", body)
        self.no("not_allowed", self.owner, "get", "kitchen")
        self.no("check_fields", self.owner, "post", "emergency", {"permissions": ["give_refunds"], "minutes": 60, "reason": "Rush"})
        self.no("check_fields", self.owner, "post", "emergency", {"permissions": ["take_orders"], "minutes": 300, "reason": "Rush"})
        self.no("not_allowed", self.manager, "post", "emergency", {"permissions": ["take_orders"], "minutes": 60, "reason": "Rush"})
        self.ok(self.owner, "post", "emergency", {"permissions": ["take_orders"], "minutes": 60, "reason": "Two waiters ill"})
        self.no("already_active", self.owner, "post", "emergency", {"permissions": ["work_kitchen"], "minutes": 60, "reason": "More"})
        self.ok(self.owner, "post", "orders", body)
        self.no("not_allowed", self.owner, "get", "kitchen")  # only what was borrowed
        self.ok(self.owner, "post", "emergency/end")
        self.no("not_allowed", self.owner, "post", "orders", body)
        self.assertEqual(AuditEntry.objects.filter(action__startswith="emergency").count(), 2)

    def test_emergency_access_ends_by_itself(self):
        from datetime import timedelta

        from django.utils import timezone

        from people.models import EmergencyAccess

        self.ok(self.owner, "post", "emergency", {"permissions": ["work_kitchen"], "minutes": 60, "reason": "Chef ill"})
        self.ok(self.owner, "get", "kitchen")
        EmergencyAccess.objects.update(ends_at=timezone.now() - timedelta(seconds=1))
        self.no("not_allowed", self.owner, "get", "kitchen")

    def test_a_revoked_permission_stops_work_at_once(self):
        RoleGrant.objects.filter(role="waiter").delete()
        self.no("not_allowed", self.waiter, "get", "orders")


class MenuAndTableTests(ServiceTestCase):
    def test_the_manager_builds_the_menu(self):
        menu = self.ok(self.manager, "post", "menu/categories", {"name": "Drinks", "gst_rate": 18})
        drinks = menu["categories"][-1]
        self.no("name_taken", self.manager, "post", "menu/categories", {"name": "drinks"})
        dish = {
            "category_id": drinks["id"], "name": "Chai", "price": 4000, "food_type": "veg",
            "option_groups": [{"name": "Extras", "pick_max": 2, "options": [{"name": "Ginger"}, {"name": "Milk", "price": 1000}]}],
        }  # fmt: skip
        chai = self.ok(self.manager, "post", "menu/dishes", dish)
        self.assertEqual(chai["option_groups"][0]["options"][1]["price"], 1000)
        both = [{"name": "Ginger", "is_usual": True}, {"name": "Milk", "price": 1000, "is_usual": True}]
        chosen = self.ok(self.manager, "put", f"menu/dishes/{chai['id']}", {**dish, "option_groups": [{"name": "Extras", "pick_max": 2, "options": both}]})
        self.assertEqual([option["is_usual"] for option in chosen["option_groups"][0]["options"]], [True, True])
        self.no(
            "bad_options", self.manager, "put", f"menu/dishes/{chai['id']}", {**dish, "option_groups": [{"name": "Extras", "pick_max": 1, "options": both}]}
        )
        changed = self.ok(self.manager, "put", f"menu/dishes/{chai['id']}", {**dish, "price": 5000, "option_groups": []})
        self.assertEqual((changed["price"], changed["option_groups"]), (5000, []))
        self.assertEqual(AuditEntry.objects.get(action="dish_changed").details["price"], [40, 50])
        self.no("not_empty", self.manager, "post", f"menu/categories/{drinks['id']}/remove")
        ids = [c["id"] for c in menu["categories"]]
        sorted_menu = self.ok(self.manager, "put", "menu/order", {"ids": ids[::-1]})
        self.assertEqual([c["name"] for c in sorted_menu["categories"]], ["Drinks", "Mains"])
        self.no("menu_changed", self.manager, "put", "menu/order", {"ids": ids[:1]})
        self.no("menu_changed", self.manager, "put", "menu/order", {"ids": ids, "seen": ids})  # somebody else sorted them meanwhile
        page = json.dumps(Client().get("/api/site/menu").json())
        self.assertLess(page.index("Drinks"), page.index("Mains"))
        self.assertIn('"price": 5000', page)
        for client in (self.waiter, self.chef, self.owner, self.cashier):
            self.no("not_allowed", client, "post", "menu/dishes", dish)  # WTR-058, CHF-051

    def test_photos_are_redrawn_and_broken_files_refused(self):
        import io

        from PIL import Image

        path = f"/api/menu/dishes/{self.dal.id}/photo"
        out = io.BytesIO()
        picture = Image.new("RGB", (640, 360), "orange")
        exif = picture.getexif()
        exif[0x010E] = "SECRET PLACE"
        picture.save(out, "JPEG", exif=exif)
        saved = self.manager.put(path, out.getvalue(), content_type="image/jpeg").json()
        photo = Client().get(saved["photo"])
        self.assertEqual((photo["Content-Type"], Image.open(io.BytesIO(photo.content)).size), ("image/webp", (800, 800)))
        self.assertNotIn(b"SECRET", photo.content)
        for bad in (b"<svg onload=alert(1)>", b"", out.getvalue()[:200]):
            self.assertEqual(self.manager.put(path, bad, content_type="image/png").json()["code"], "not_a_photo")
        self.ok(self.manager, "post", f"menu/dishes/{self.dal.id}/photo/remove")
        self.assertEqual(Client().get(saved["photo"]).status_code, 404)

    def test_tables(self):
        made = self.ok(self.manager, "post", "tables", {"name": "T9", "section": "Garden", "seats": 4})["tables"]
        table = next(t for t in made if t["name"] == "T9")
        self.no("name_taken", self.manager, "post", "tables", {"name": "t9", "seats": 2})
        after = self.ok(self.manager, "post", "tables/assign", {"table_ids": [table["id"]], "waiter_id": self.waiter2.id})["tables"]
        self.assertEqual(next(t for t in after if t["name"] == "T9")["waiter"]["id"], self.waiter2.id)
        self.no("not_a_waiter", self.manager, "post", "tables/assign", {"table_ids": [table["id"]], "waiter_id": self.staff["chef"].id})
        self.ok(self.manager, "post", f"tables/{table['id']}/remove")
        self.assertFalse(Table.objects.get(pk=table["id"]).is_active)
        for client in (self.waiter, self.owner):
            self.no("not_allowed", client, "post", "tables", {"name": "X", "seats": 1})  # OWN-042

    def test_the_public_menu_shows_taxes_hours_and_nothing_internal(self):
        from restaurant.models import Restaurant

        self.send(self.open(), (self.dal, 1))
        hours = [[["11:00", "15:00"], ["18:00", "23:30"]]] + [[]] * 6
        Restaurant.objects.update(gst_status="regular", gstin="27AAPFU0939F1ZV", opening_hours=hours, service_charge_percent=5)
        self.dal.gst_rate = 18
        self.dal.save()
        site, menu = (Client().get(f"/api/{path}").json() for path in ("site", "site/menu"))
        self.assertEqual(site["tax"], {"gst": True, "inside": False, "rate": "5.00", "composition": False, "service_charge": "5.00", "service_amount": 0})
        self.assertEqual(site["week"][0], hours[0])
        dal, roti = (next(d for d in menu["categories"][0]["dishes"] if d["name"] == name) for name in ("Dal", "Roti"))
        self.assertEqual((dal["gst_rate"], dal["price"], roti["gst_rate"]), ("18.00", 20000, None))
        for secret in ("Waiter Person", "waiter2", "Table 1", "27AAPFU0939F1ZV"):
            self.assertNotIn(secret, json.dumps([site, menu]))  # CUS-048 to CUS-052
