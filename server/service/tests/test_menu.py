"""Changing the menu: many prices at once, the Owner's approval, courses, stations, and the menu as a file."""

import io

from openpyxl import Workbook, load_workbook

from restaurant.models import Restaurant
from restaurant.sheets import MOST_BYTES
from service.models import Category, Dish

from .base import ServiceTestCase


class PriceTests(ServiceTestCase):
    def prices(self):
        return dict(Dish.objects.order_by("id").values_list("name", "price"))

    def change(self, client=None, **data):
        shown = self.ok(client or self.manager, "post", "menu/prices", data)["dishes"]
        return shown, {**data, "save": True, "seen": {str(d["id"]): d["new_price"] for d in shown}}

    def test_many_prices_at_once(self):
        Dish.objects.filter(pk=self.dal.pk).update(half_price=11000)
        shown, save = self.change(percent="7.5")
        self.assertEqual([(d["name"], d["new_price"], d["new_half_price"]) for d in shown], [
            ("Dal", 21500, 11800), ("Roti", 3200, None), ("Lassi", 9700, None)])  # fmt: skip
        self.assertEqual(self.prices()["Dal"], 20000)  # nothing is saved yet
        Dish.objects.filter(pk=self.roti.pk).update(price=5000)
        self.no("menu_changed", self.manager, "post", "menu/prices", save)
        _, save = self.change(percent="7.5", whole_rupees=False)
        self.ok(self.manager, "post", "menu/prices", save)
        self.assertEqual(self.prices(), {"Dal": 21500, "Roti": 5375, "Lassi": 9675})

    def test_the_owner_approves_new_prices(self):
        rules = self.ok(self.owner, "get", "money-rules")["rules"]
        self.ok(self.owner, "put", "money-rules", {**rules, "owner_approves_prices": True})
        body = {"category_id": self.dal.category_id, "name": "Dal Fry", "price": 24000, "food_type": "veg"}
        done = self.ok(self.manager, "put", f"menu/dishes/{self.dal.id}", body)
        self.assertEqual((done["name"], done["price"], done["price_asked"]), ("Dal Fry", 20000, "New price for Dal: ₹200 to ₹240"))
        ask = self.ok(self.owner, "get", "approvals")["approvals"][0]
        self.no("own_request", self.manager, "post", f"approvals/{ask['id']}/decide", {"approve": True})
        self.ok(self.owner, "post", f"approvals/{ask['id']}/decide", {"approve": True})
        self.assertEqual(self.prices()["Dal Fry"], 24000)
        _, save = self.change(percent="10")
        self.ok(self.manager, "post", "menu/prices", save)
        self.assertEqual(self.prices()["Roti"], 3000)
        ask = self.ok(self.owner, "get", "approvals")["approvals"][0]
        self.ok(self.owner, "post", f"approvals/{ask['id']}/decide", {"approve": True})
        self.assertEqual(self.prices()["Roti"], 3300)

    def test_courses_and_stations(self):
        self.ok(self.manager, "post", "menu/courses", {"name": "Mains"})
        first, second = self.ok(self.manager, "post", "menu/courses", {"name": "Starters", "position": 0})["courses"]
        self.assertEqual((first["name"], second["name"]), ("Starters", "Mains"))
        self.ok(self.manager, "put", f"menu/dishes/{self.dal.id}", {
            "category_id": self.dal.category_id, "name": "Dal", "price": 20000, "food_type": "veg", "course_id": second["id"]})  # fmt: skip
        self.no("name_taken", self.manager, "post", "menu/courses", {"name": "mains"})
        off = self.ok(self.manager, "post", f"menu/courses/{second['id']}/use", {"is_active": False})
        self.assertEqual(([c["name"] for c in off["courses"]], [c["is_active"] for c in off["all_courses"]]), (["Starters"], [True, False]))
        order = self.open()
        self.assertEqual([t["waits_for"] for t in self.send(order, (self.dal, 1))["tickets"]], [""])  # it holds nothing back now
        self.ok(self.manager, "post", f"menu/courses/{second['id']}/use", {"is_active": True})
        self.send(order, (self.dal, 1))
        self.ok(self.manager, "post", f"menu/courses/{second['id']}/remove")
        self.dal.refresh_from_db()
        self.assertIsNone(self.dal.course_id)
        self.assertEqual(self.ok(self.waiter, "get", f"orders/{order['id']}")["id"], order["id"])
        self.no("name_taken", self.manager, "put", "menu/stations", {"rows": [{"name": "A"}, {"name": "a"}]})
        found = self.ok(self.manager, "put", "menu/stations", {"rows": [{"name": "Tandoor", "target_minutes": 8}]})
        self.assertEqual(found["stations"][0]["target_minutes"], 8)


    def test_everybody_who_sells_sees_the_menu_but_not_what_it_costs(self):
        Dish.objects.update(cost_price=9000)
        for client in (self.waiter, self.cashier, self.owner):
            found = self.ok(client, "get", "menu/edit")
            self.assertEqual((found["gst_rate"], "cost_price" in found["categories"][0]["dishes"][0]), ("5.00", False))
        self.assertEqual(self.ok(self.manager, "get", "menu/edit")["categories"][0]["dishes"][0]["cost_price"], 9000)
        self.no("not_allowed", self.chef, "get", "menu/edit")


class FileTests(ServiceTestCase):
    def post(self, data, client=None, **options):
        query = "&".join(f"{k}={v}" for k, v in options.items())
        return (client or self.manager).post(f"/api/menu/file?{query}", data, content_type="application/octet-stream")

    def csv(self, *lines, **options):
        return self.post("\n".join(lines).encode(), **options)

    def excel(self, *rows):
        book, out = Workbook(), io.BytesIO()
        for row in rows:
            book.active.append(row)
        book.save(out)
        return out.getvalue()

    def test_a_file_adds_and_changes_dishes(self):
        lines = ("Name,Category,Price,Food type,Code", "dal,mains,210.50,,", "Tikka,Starters,280,veg,T1", "Roti,Mains,,,", ",,,,")
        found = self.csv(*lines).json()
        self.assertEqual([(r["line"], r["name"], r["what"]) for r in found["rows"]], [(2, "dal", "change"), (3, "Tikka", "new"), (4, "Roti", "same")])
        self.assertEqual((found["categories"], Dish.objects.count()), (["Starters"], 3))
        self.assertEqual(self.csv(*lines, save="true").status_code, 200)
        self.dal.refresh_from_db()
        self.assertEqual((self.dal.name, self.dal.price), ("dal", 21050))
        again = self.csv(*lines, save="true").json()
        self.assertEqual((again["new"], again["changed"], again["same"]), (0, 0, 3))  # the same file makes no copies
        renamed = self.csv("Name,Category,Price,Code", "Paneer Tikka,Starters,,T1", save="true").json()
        self.assertEqual(renamed["changed"], 1)  # found by its code
        self.assertEqual(Dish.objects.filter(name="Paneer Tikka", price=28000).count(), 1)

    def test_problems_are_shown_with_their_line(self):
        lines = (
            "Name,Category,Price,Half price,Food type,Vegan",
            "Soup,Starters,abc,,veg,",
            "Soup,Starters,100,,,",
            "Soup,Starters,100,120,veg,",
            "=1+1,Starters,100,,veg,",
            "Omelette,Starters,100,,egg,yes",
            ",Starters,100,,veg,",
            "Salad,Starters,100,,veg,",
            "salad,starters,120,,veg,",
        )
        found = self.csv(*lines).json()
        self.assertEqual([r["line"] for r in found["rows"] if r["what"] == "problem"], [2, 3, 4, 5, 6, 7, 9])
        self.assertEqual(self.csv(*lines, save="true").json()["code"], "has_problems")
        self.assertEqual(self.csv(*lines, save="true", skip_problems="true").json()["new"], 1)
        self.assertEqual(Dish.objects.filter(category__name="Starters").count(), 1)
        lines = "Name,Category,Price,Food type,Station", "Soup,Starters,100,veg,Bar", "Salad,Starters,130,veg,"
        found = self.csv(*lines, update="false", save="true").json()
        self.assertEqual((found["new"], found["skipped"], found["stations"]), (1, 1, ["Bar"]))
        self.assertEqual((Dish.objects.get(name="Soup").station.name, Dish.objects.get(name="Salad").price), ("Bar", 10000))

    def test_excel_and_its_dangers(self):
        found = self.post(self.excel(["Dish", "Category", "Rate", "Type"], ["Kheer", "Sweets", 120.5, "Veg"], ["Halwa", "Sweets", "=9*9", "Veg"]))
        self.assertEqual([r["what"] for r in found.json()["rows"]], ["new", "problem"])
        self.assertEqual(self.post(b"PK\x03\x04 broken").json()["code"], "not_a_sheet")
        self.assertEqual(self.post(b"\xff\xfe\x00\x00").json()["code"], "not_a_sheet")
        self.assertEqual(self.post(b"").json()["code"], "empty_file")
        self.assertEqual(self.post(b"a,b\n1,2").json()["code"], "no_headings")
        self.assertEqual(self.post(b"x" * (MOST_BYTES + 1)).json()["code"], "too_big")
        self.assertEqual(self.csv("Name", *["a"] * 2001).json()["code"], "too_many_lines")

    def test_the_menu_goes_out_and_comes_back(self):
        Category.objects.create(name="Drinks")
        Dish.objects.filter(pk=self.roti.pk).update(name="=cmd()")
        for kind in ("xlsx", "csv"):
            response = self.manager.get(f"/api/menu/file.{kind}")
            self.assertIn(f"menu.{kind}", response["Content-Disposition"])
            if kind == "xlsx":
                rows = list(load_workbook(io.BytesIO(response.content)).active.values)
                self.assertEqual([row[0] for row in rows], ["Name", "Dal", "'=cmd()", "Lassi"])
            else:
                self.assertIn("'=cmd()", response.content.decode())
        Dish.objects.filter(pk=self.roti.pk).update(name="Roti")
        body = self.manager.get("/api/menu/file.xlsx").content
        self.assertEqual(self.post(body).json()["same"], 3)

    def test_new_prices_in_a_file_wait_for_the_owner(self):
        Restaurant.objects.update(owner_approves_prices=True)
        found = self.csv("Name,Category,Price,Description", "Dal,Mains,250,Yellow lentils", save="true").json()
        self.assertEqual(found["prices_wait"], 1)
        self.dal.refresh_from_db()
        self.assertEqual((self.dal.price, self.dal.description), (20000, "Yellow lentils"))
        ask = self.ok(self.owner, "get", "approvals")["approvals"][0]
        self.ok(self.owner, "post", f"approvals/{ask['id']}/decide", {"approve": True})
        self.dal.refresh_from_db()
        self.assertEqual(self.dal.price, 25000)
