import uuid

from people.models import Staff
from people.permissions import Role
from people.tests.helpers import ApiTestCase, make_staff
from service.models import Category, Dish, Option, OptionGroup, Table


class ServiceTestCase(ApiTestCase):
    """A small menu, three tables and two waiters: 'waiter' looks after table 1, 'waiter2' after table 2."""

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.fill()

    @classmethod
    def fill(cls):
        cls.waiter2 = make_staff(Role.WAITER, "waiter2")
        mains = Category.objects.create(name="Mains", position=1)
        cls.dal = Dish.objects.create(category=mains, name="Dal", price=20000, food_type="veg")
        cls.roti = Dish.objects.create(category=mains, name="Roti", price=3000, food_type="veg", position=1)
        cls.lassi = Dish.objects.create(category=mains, name="Lassi", price=9000, food_type="veg", position=2)
        size = OptionGroup.objects.create(dish=cls.lassi, name="Size", pick_min=1, pick_max=1)
        cls.small, cls.large = (Option.objects.create(group=size, name=n, price=p) for n, p in (("Small", 0), ("Large", 4000)))
        cls.t1 = Table.objects.create(name="1", seats=4, waiter=Staff.objects.get(username="waiter"))
        cls.t2 = Table.objects.create(name="2", seats=2, waiter=cls.waiter2)
        cls.t3 = Table.objects.create(name="3", seats=6)

    def setUp(self):
        self.owner, self.manager, self.cashier, self.waiter, self.chef = (
            self.client_for(role) for role in (Role.OWNER, Role.MANAGER, Role.CASHIER, Role.WAITER, Role.CHEF)
        )

    def ok(self, client, method, path, body=None):
        response = self.call(client, method, path, body)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def no(self, code, client, method, path, body=None):
        response = self.call(client, method, path, body)
        self.assertGreaterEqual(response.status_code, 400, response.content)
        self.assertEqual(response.json()["code"], code, response.content)
        return response.json()

    def open(self, client=None, table=None, **more):
        table = table or self.t1
        return self.ok(client or self.waiter, "post", "orders", {"key": str(uuid.uuid4()), "kind": "dine_in", "table_id": table.id, **more})

    def items(self, *wanted):
        return [{"dish_id": dish.id, "quantity": quantity} for dish, quantity in wanted]

    def send(self, order, *wanted, client=None, key=None, items=None, **more):
        body = {"key": key or str(uuid.uuid4()), "items": items or self.items(*wanted), **more}
        return self.ok(client or self.waiter, "post", f"orders/{order['id']}/send", body)

    def kitchen(self, to, order_id=None):
        for ticket in self.ok(self.chef, "get", "kitchen")["tickets"]:
            self.ok(self.chef, "post", f"kitchen/tickets/{ticket['id']}/move", {"to": to})
