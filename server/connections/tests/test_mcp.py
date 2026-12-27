"""AI assistants and scripts that work as one of the staff, by a personal key."""

import json
from datetime import timedelta

from django.test import Client
from django.utils import timezone

from connections.mcp import TOOLS, operation, tool
from connections.models import PersonalKey
from connections.tests.test_connections import Software
from people.models import AuditEntry, Staff
from people.permissions import Role
from service.models import Dish, Order

META = {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}}


class McpTests(Software):
    def personal(self, role=Role.OWNER):
        """Only the Owner makes keys on the page. The others get theirs here to prove that a key never opens more than its person may."""
        secret = self.ok(self.owner, "post", "connections/personal", {"name": "Desktop helper"})["secret"]
        if role != Role.OWNER:
            PersonalKey.objects.order_by("id").last()
            person = Staff.objects.filter(role=role).first() or self.client_for(role) and Staff.objects.get(role=role)
            PersonalKey.objects.filter(ending=secret[-4:]).update(person=person)
        return secret

    def send(self, secret, method, params=None, status=200, headers=None, number=1):
        name = (params or {}).get("name")
        headers = {"MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, **({"Mcp-Name": name} if name else {}), **(headers or {})}
        body = {"jsonrpc": "2.0", "method": method, "params": {**(params or {}), "_meta": META}, **({"id": number} if number else {})}
        answer = Client().post("/api/mcp", body, content_type="application/json", headers={"Authorization": f"Bearer {secret}", **headers})
        self.assertEqual(answer.status_code, status, answer.content)
        return answer.json() if answer.content else None

    def use(self, secret, tool_name, **values):
        result = self.send(secret, "tools/call", {"name": tool_name, "arguments": values})["result"]
        self.assertEqual(json.loads(result["content"][0]["text"]), result.get("structuredContent", json.loads(result["content"][0]["text"])))
        return result["isError"], json.loads(result["content"][0]["text"])

    def test_every_tool_is_a_call_of_ours_and_has_a_shape(self):
        for name in TOOLS:
            with self.subTest(name):
                self.assertTrue(operation(name).auth_callbacks)
                shape = tool(name)["inputSchema"]
                self.assertFalse({"key", "pin", "approver_id"} & set(shape["properties"]))
                self.assertLessEqual(set(shape["required"]), set(shape["properties"]))
        self.assertFalse(
            [one for one in TOOLS.values() if one[1].startswith(("/team", "/roles", "/connections", "/backups", "/me/", "/payment", "/emergency", "/wages"))]
        )

    def test_a_key_opens_what_its_person_may_and_no_more(self):
        manager, waiter = self.personal(Role.MANAGER), self.personal(Role.WAITER)
        names = {role: {one["name"] for one in self.send(secret, "tools/list")["result"]["tools"]} for role, secret in (("m", manager), ("w", waiter))}
        self.assertIn("create_menu_item", names["m"])
        self.assertIn("create_order", names["w"])
        self.assertFalse({"create_menu_item", "refund_order", "profit_and_loss", "decide_leave_request"} & names["w"])
        self.assertEqual(
            self.send(waiter, "tools/call", {"name": "set_menu_item_price", "arguments": {"dish_id": self.dal.id, "price": 100}})["error"]["code"], -32602
        )
        self.assertNotEqual(Dish.objects.get(pk=self.dal.id).price, 100)

    def test_it_works_like_the_person_and_the_log_says_so(self):
        waiter = self.personal(Role.WAITER)
        bad, made = self.use(waiter, "create_order", kind="takeaway", guest_name="Asha", items=[{"dish_id": self.dal.id, "quantity": 2}])
        self.assertFalse(bad, made)
        order = Order.objects.get(pk=made["order"]["id"])
        self.assertEqual(order.lines.count(), 1)
        self.assertEqual(self.use(waiter, "get_order", order_id=order.id)[1]["id"], order.id)
        manager = self.personal(Role.MANAGER)
        self.assertFalse(self.use(manager, "set_menu_item_price", dish_id=self.dal.id, price=31000)[0])
        self.assertEqual(Dish.objects.get(pk=self.dal.id).price, 31000)
        entry = AuditEntry.objects.filter(action="dish_changed").first()
        self.assertEqual((entry.actor_role, entry.details["through"]), (Role.MANAGER, "Desktop helper"))

    def test_what_is_wrong_is_said(self):
        manager = self.personal(Role.MANAGER)
        bad, said = self.use(manager, "set_menu_item_price", dish_id=self.dal.id, price=-5)
        self.assertTrue(bad and "price" in said["fields"])
        self.assertIn("Not known here: colour", self.use(manager, "create_floor", name="Roof", colour="red")[1]["message"])
        self.assertIn("dish_id", self.use(manager, "set_menu_item_price", dish_id="1/../2", price=5)[1]["message"])
        self.assertTrue(self.use(manager, "get_order", order_id=999999)[0])
        self.assertIn("Not known here: pin", self.use(manager, "refund_order", bill_id=1, pin="1234")[1]["message"])

    def test_keys_that_open_nothing(self):
        secret = self.personal()
        self.assertEqual(self.send("rf_wrong", "tools/list", status=401)["error"]["code"], -32000)
        self.assertEqual(self.owner.post("/api/mcp", "{}", content_type="application/json").status_code, 401)  # being signed in is not a key
        self.assertEqual(self.call(Client(), "get", "orders", headers={"Authorization": f"Bearer {secret}"}).status_code, 401)
        self.send(secret, "tools/list", status=403, headers={"Origin": "https://evil.example"})
        listed = self.ok(self.owner, "get", "connections")["personal"][0]
        self.assertNotIn(secret, str(listed))
        self.assertEqual(self.call(self.manager, "post", f"connections/personal/{listed['id']}/revoke").status_code, 403)
        Staff.objects.filter(role=Role.OWNER).update(must_change_password=True)
        self.send(secret, "tools/list", status=401)
        Staff.objects.filter(role=Role.OWNER).update(must_change_password=False)
        self.ok(self.owner, "post", f"connections/personal/{listed['id']}/revoke")
        self.send(secret, "tools/list", status=401)

    def test_a_key_is_slowed_down(self):
        secret = self.personal()
        from people import limits

        for _ in range(120):
            limits.count(f"personal:{PersonalKey.objects.get().id}")
        self.send(secret, "tools/list", status=429)
        self.assertGreater(PersonalKey.objects.get().made_at, timezone.now() - timedelta(minutes=5))

    def test_the_words_of_the_protocol(self):
        secret = self.personal()
        found = self.send(secret, "server/discover")["result"]
        self.assertEqual((found["resultType"], found["supportedVersions"][0]), ("complete", "2026-07-28"))
        self.assertEqual(self.send(secret, "resources/list", status=404)["error"]["code"], -32601)
        self.assertEqual(self.send(secret, "tools/list", status=400, headers={"Mcp-Method": "tools/call"})["error"]["code"], -32020)
        self.assertIsNone(self.send(secret, "notifications/cancelled", status=202, number=None))
        self.assertEqual(Client().get("/api/mcp").status_code, 405)

        def old(method, params=None, **headers):  # before 2026-07-28, with a handshake
            return (
                Client()
                .post(
                    "/api/mcp",
                    {"jsonrpc": "2.0", "id": "a", "method": method, "params": params or {}},
                    content_type="application/json",
                    headers={"Authorization": f"Bearer {secret}", **headers},
                )
                .json()
            )

        self.assertEqual(old("initialize", {"protocolVersion": "2025-06-18"})["result"]["protocolVersion"], "2025-06-18")
        self.assertEqual(old("initialize", {"protocolVersion": "1999-01-01"})["result"]["protocolVersion"], "2025-11-25")
        self.assertTrue(old("tools/list", **{"MCP-Protocol-Version": "2025-06-18"})["result"]["tools"])
        self.assertEqual(old("tools/list", **{"MCP-Protocol-Version": "1999-01-01"})["error"]["code"], -32022)
