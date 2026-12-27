"""Staff accounts, roles and the audit log (MGR-032 to 037, OWN-027, 032, 044, ALL-015)."""

import ast
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.db import DatabaseError, transaction
from django.test import Client
from django.utils import timezone

from people.audit import ACTIONS
from people.models import AuditEntry, RoleGrant, Staff
from people.permissions import Role

from .helpers import PASSWORD, ApiTestCase

OTHERS = [Role.CASHIER, Role.WAITER, Role.CHEF, Role.KITCHEN]


class TeamTests(ApiTestCase):
    def new_member(self, **changes):
        return {"full_name": "New Person", "username": "new.person", "role": "waiter"} | changes

    def test_who_can_create_whom(self):
        for creator, allowed in [(Role.OWNER, [Role.MANAGER, *OTHERS]), (Role.MANAGER, OTHERS)]:
            client = self.client_for(creator)
            for role in Role:
                with self.subTest(creator=creator, role=role):
                    response = self.call(client, "post", "team", self.new_member(role=role, username=f"{creator}-{role}"))
                    self.assertEqual(response.status_code, 200 if role in allowed else 403)

    def test_a_new_person_signs_in_with_the_temporary_password(self):
        made = self.call(self.client_for(Role.MANAGER), "post", "team", self.new_member()).json()
        response = self.call(Client(), "post", "sign-in", {"username": "new.person", "password": made["temporary_password"]})
        self.assertTrue(response.json()["me"]["must_change_password"])
        self.assertNotIn(made["temporary_password"], str(list(AuditEntry.objects.values())))

    def test_the_owner_types_a_password_and_no_username(self):
        owner, new = self.client_for(Role.OWNER), {"full_name": "Asha Rao", "email": "asha@example.com", "password": "Copper-lantern-77", "role": "cashier"}
        made = self.call(owner, "post", "team", new).json()
        self.assertEqual((made["member"]["username"], made["temporary_password"]), ("asha", ""))
        self.assertFalse(
            self.call(Client(), "post", "sign-in", {"username": "asha@example.com", "password": new["password"]}).json()["me"]["must_change_password"]
        )
        self.assertNotIn(new["password"], str(list(AuditEntry.objects.values())))
        self.assertEqual(self.call(owner, "post", "team", {**new, "full_name": "Other"}).json()["code"], "email_taken")
        self.assertEqual(self.call(owner, "post", "team", {**new, "email": "asha@example.org"}).json()["member"]["username"], "asha-2")
        self.assertEqual(self.call(owner, "post", "team", {**new, "email": ""}).json()["code"], "no_name")
        self.assertEqual(self.call(owner, "post", "team", {**new, "email": "", "phone": "98100 00001", "password": "12345678"}).status_code, 422)

    def test_only_an_unused_account_is_deleted(self):
        owner = self.client_for(Role.OWNER)
        made = self.call(owner, "post", "team", self.new_member()).json()["member"]
        self.assertEqual(self.call(owner, "delete", f"team/{made['id']}").status_code, 200)
        self.assertFalse(Staff.objects.filter(pk=made["id"]).exists())
        self.client_for(Role.WAITER)
        self.call(self.client_for(Role.WAITER), "post", "clock/in")
        self.assertEqual(self.call(owner, "delete", f"team/{self.staff[Role.WAITER].id}").json()["code"], "has_history")
        self.assertEqual(self.call(self.client_for(Role.MANAGER), "delete", f"team/{self.staff[Role.MANAGER].id}").status_code, 403)
        self.assertEqual(self.call(owner, "delete", f"team/{self.staff[Role.OWNER].id}").status_code, 403)

    def test_usernames_are_unique_whatever_the_case(self):
        response = self.call(self.client_for(Role.MANAGER), "post", "team", self.new_member(username="WAITER"))
        self.assertEqual(response.json()["fields"], {"username": "Already taken."})

    def test_a_manager_cannot_touch_the_owner_or_another_manager(self):
        client = self.client_for(Role.MANAGER)
        for role in (Role.OWNER, Role.MANAGER):
            person = self.staff[role]
            for method, path, body in [
                ("put", f"team/{person.id}", {"full_name": "Hacked", "role": "waiter"}),
                ("post", f"team/{person.id}/password", {}),
                ("post", f"team/{person.id}/switch-off", {"reason": "because"}),
            ]:
                with self.subTest(role=role, path=path):
                    self.assertEqual(self.call(client, method, path, body).status_code, 403)
        self.assertFalse(Staff.objects.filter(full_name="Hacked").exists())

    def test_a_manager_cannot_promote_someone_to_manager(self):
        body = {"full_name": "Waiter Person", "role": "manager"}
        response = self.call(self.client_for(Role.MANAGER), "put", f"team/{self.staff[Role.WAITER].id}", body)
        self.assertEqual(response.status_code, 403)

    def test_switching_off_ends_their_session(self):
        waiter, manager = self.client_for(Role.WAITER), self.client_for(Role.MANAGER)
        path = f"team/{self.staff[Role.WAITER].id}"
        self.assertEqual(self.call(manager, "post", f"{path}/switch-off", {"reason": "Left the job"}).status_code, 200)
        self.assertIsNone(waiter.get("/api/session").json()["me"])
        sign_in = {"username": "waiter", "password": PASSWORD}
        self.assertEqual(self.call(Client(), "post", "sign-in", sign_in).status_code, 400)
        self.assertEqual(AuditEntry.objects.get(action="staff_switched_off").reason, "Left the job")
        self.call(manager, "post", f"{path}/switch-on", {"reason": "Came back"})
        self.assertEqual(self.call(Client(), "post", "sign-in", sign_in).status_code, 200)

    def test_a_new_password_ends_their_session(self):
        waiter = self.client_for(Role.WAITER)
        self.call(self.client_for(Role.MANAGER), "post", f"team/{self.staff[Role.WAITER].id}/password")
        self.assertIsNone(waiter.get("/api/session").json()["me"])

    def test_the_list_hides_contact_details_of_people_you_do_not_look_after(self):
        Staff.objects.update(phone="+91 90000 00000")
        members = {m["role"]: m for m in self.call(self.client_for(Role.MANAGER), "get", "team").json()["members"]}
        self.assertEqual(len(members), 6)
        self.assertIsNone(members["owner"]["phone"])
        self.assertIsNone(members["owner"]["username"])
        self.assertEqual(members["waiter"]["phone"], "+91 90000 00000")

    def test_staff_cannot_be_deleted_once_they_have_history(self):
        self.call(self.client_for(Role.MANAGER), "post", "team", self.new_member())
        with self.assertRaises(DatabaseError), transaction.atomic():
            Staff.objects.filter(role=Role.MANAGER)._raw_delete("default")
            from django.db import connection

            connection.check_constraints()


class RoleTests(ApiTestCase):
    def test_the_owner_can_give_and_take_a_permission_at_once(self):
        owner, manager = self.client_for(Role.OWNER), self.client_for(Role.MANAGER)
        self.assertEqual(self.call(manager, "get", "audit").status_code, 403)
        self.call(owner, "put", "roles/manager", {"permissions": ["view_audit_log"]})
        self.assertEqual(self.call(manager, "get", "audit").status_code, 200)
        self.assertEqual(self.call(manager, "get", "team").status_code, 403)
        entry = AuditEntry.objects.get(action="role_changed")
        self.assertEqual(entry.details["added"], ["Read the audit log"])
        self.assertIn("Manage staff accounts", entry.details["removed"])

    def test_some_permissions_can_never_be_given_or_taken(self):
        owner, before = self.client_for(Role.OWNER), RoleGrant.objects.count()
        for role, permissions in [
            ("manager", ["manage_team", "edit_roles"]),
            ("waiter", ["manage_team"]),
            ("waiter", ["made_up"]),
            ("owner", ["manage_team"]),
        ]:
            with self.subTest(role=role):
                response = self.call(owner, "put", f"roles/{role}", {"permissions": permissions})
                self.assertEqual(response.status_code, 422)
        self.assertEqual(RoleGrant.objects.count(), before)
        self.assertEqual(self.call(owner, "put", "roles/administrator", {"permissions": []}).status_code, 422)


class AuditTests(ApiTestCase):
    def test_the_database_refuses_to_change_history(self):
        self.call(self.client_for(Role.OWNER), "post", "sign-out")
        for change in (lambda: AuditEntry.objects.update(subject="x"), lambda: AuditEntry.objects.all().delete()):
            with self.assertRaises(DatabaseError), transaction.atomic():
                change()
        self.assertEqual(AuditEntry.objects.count(), 1)

    def test_filters(self):
        owner, manager = self.client_for(Role.OWNER), self.client_for(Role.MANAGER)
        self.call(manager, "post", "team", {"full_name": "New Person", "username": "np1", "role": "chef"})
        self.call(owner, "put", "roles/manager", {"permissions": ["manage_team", "view_audit_log"]})
        today = timezone.localdate()

        def found(**query):
            return [e["action"] for e in self.call(owner, "get", "audit", query).json()["entries"]]

        self.assertEqual(len(found()), 2)
        self.assertEqual(found(entity="Staff"), [ACTIONS["role_changed"], ACTIONS["staff_added"]])
        self.assertEqual((found(entity="Order"), found(page=2)), ([], []))
        self.assertEqual(self.call(owner, "get", "audit").json()["entities"], ["Staff"])
        self.assertEqual(len(found(since=today, until=today)), 2)
        self.assertEqual(found(until=today - timedelta(days=1)), [])
        self.assertEqual(self.call(owner, "get", "audit", {"until": "9999-12-31"}).status_code, 422)

    def test_every_action_used_in_the_code_has_a_name(self):
        """record() refuses unknown actions; this finds them before a person does."""
        for file in Path(settings.BASE_DIR).glob("[pmrs]*/*.py"):
            for node in ast.walk(ast.parse(file.read_text())):
                if isinstance(node, ast.Call) and getattr(node.func, "id", getattr(node.func, "attr", "")) == "record":
                    for value in ast.walk(node.args[1]):
                        if isinstance(value, ast.Constant) and isinstance(value.value, str):
                            self.assertIn(value.value, ACTIONS, file)
