"""Work here through an AI assistant or a script, by the Model Context Protocol (modelcontextprotocol.io).

Whoever shows a personal key is that person. A tool is nothing but one of the calls our own screens make, so rights, checks and the audit log
are the same. Only the calls listed here can be made: nothing about accounts, passwords, roles, payments that arrive, backups or keys.
"""

import json
import re
import uuid
from datetime import timedelta
from io import BytesIO
from urllib.parse import urlencode

from django.conf import settings
from django.contrib.sessions.backends.signed_cookies import SessionStore
from django.core.handlers.wsgi import WSGIRequest
from django.http import HttpResponse, JsonResponse
from django.urls import resolve
from django.utils import timezone
from ninja import Router

from guests.visitors import hashed
from people import limits
from restroflow.pulse import bump

from .models import PersonalKey

router = Router()
A_MINUTE = 120  # calls
NEW, OLD = ["2026-07-28"], ["2025-11-25", "2025-06-18", "2025-03-26"]  # the old ones begin with a handshake
SERVER = {"name": "restroflow", "version": "1.0.0"}
ABOUT = (
    "RestroFlow runs one restaurant in India. Amounts of money are whole paise: 100 is one rupee. Days are written YYYY-MM-DD, times with their "
    "offset, such as 2026-12-31T19:30:00+05:30. Look up ids with the tools that list things before you change something."
)
# name: (method, address, what it does)
TOOLS = {
    "dashboard_summary": ("GET", "/home", "The figures of the dashboard: sales, orders, profit, and what needs attention."),
    "service_today": ("GET", "/today", "What happens in the restaurant right now: tables, orders, waiting guests."),
    "list_open_orders": ("GET", "/orders", "Orders, newest first. Without a status: those that are still open."),
    "order_history": ("GET", "/orders/history", "Finished and cancelled orders of some days."),
    "get_order": ("GET", "/orders/{int:order_id}", "One order with its dishes."),
    "create_order": ("POST", "/quick-orders", "Make an order and send its dishes to the kitchen. The prices come from the menu."),
    "send_dishes": ("POST", "/orders/{int:order_id}/send", "Add dishes to an open order and send them to the kitchen."),
    "cancel_order": ("POST", "/orders/{int:order_id}/cancel", "Cancel an order that is not paid."),
    "list_bills": ("GET", "/bills", "Bills, newest first."),
    "get_bill": ("GET", "/bills/{int:bill_id}", "One bill with its taxes, payments and refunds."),
    "refund_order": ("POST", "/bills/{int:bill_id}/refunds", "Give back all or a part of a paid bill. Needs a reason."),
    "list_tables": ("GET", "/tables", "All tables with their floor, seats and state."),
    "create_floor": ("POST", "/floors", "Add a floor or an area."),
    "update_floor": ("PUT", "/floors", "Rename a floor."),
    "create_table": ("POST", "/tables", "Add one table."),
    "create_tables_bulk": ("POST", "/tables/many", "Add many tables that are numbered one after the other."),
    "update_table": ("PUT", "/tables/{int:table_id}", "Change a table."),
    "update_table_status": ("POST", "/tables/{int:table_id}/state", "Mark a table as available, occupied, reserved, being cleaned or out of service."),
    "delete_table": ("POST", "/tables/{int:table_id}/remove", "Remove a table that is not in use."),
    "list_reservations": ("GET", "/bookings", "Bookings of some days."),
    "create_reservation": ("POST", "/bookings", "Book a table for guests."),
    "update_reservation": ("PUT", "/bookings/{int:booking_id}", "Change a booking."),
    "update_reservation_status": ("POST", "/bookings/{int:booking_id}/status", "Confirm, seat, complete or cancel a booking, or mark that nobody came."),
    "get_menu": ("GET", "/menu/edit", "The whole menu with categories, dishes, options, prices and what is sold out."),
    "create_menu_category": ("POST", "/menu/categories", "Add a category to the menu."),
    "update_menu_category": ("PUT", "/menu/categories/{int:category_id}", "Change a category. What you leave out goes back to its default."),
    "reorder_menu_categories": ("PUT", "/menu/order", "Put all categories in a new order."),
    "delete_menu_category": ("POST", "/menu/categories/{int:category_id}/remove", "Remove an empty category."),
    "create_menu_item": ("POST", "/menu/dishes", "Add a dish."),
    "update_menu_item": ("PUT", "/menu/dishes/{int:dish_id}", "Change a dish. Send all its fields: what you leave out goes back to its default."),
    "set_menu_item_price": ("PUT", "/menu/dishes/{int:dish_id}/price", "Change only the price of a dish."),
    "set_menu_item_availability": ("PUT", "/dishes/{int:dish_id}/availability", "Mark a dish as sold out, or as available again."),
    "delete_menu_item": ("POST", "/menu/dishes/{int:dish_id}/remove", "Take a dish off the menu."),
    "list_ingredients": ("GET", "/stock/items", "All ingredients with their stock and cost."),
    "create_ingredient": ("POST", "/stock/items", "Add an ingredient to the stock."),
    "get_recipe": ("GET", "/stock/recipes/{kind}/{int:thing_id}", "The recipe of a dish, an option or an ingredient made here."),
    "set_recipe": ("PUT", "/stock/recipes/{kind}/{int:thing_id}", "Write the recipe of a dish, an option or an ingredient made here."),
    "list_shifts": ("GET", "/shifts", "The duty plan of some days."),
    "list_attendance": ("GET", "/staff-times", "When staff worked."),
    "staff_performance": ("GET", "/staff-performance", "Orders, sales and hours of each person."),
    "list_leave_requests": ("GET", "/leave", "Requests for leave."),
    "decide_leave_request": ("POST", "/leave/{int:leave_id}/decide", "Approve or refuse a request for leave."),
    "clock_in": ("POST", "/clock/in", "Start your own working time."),
    "clock_out": ("POST", "/clock/out", "End your own working time."),
    "list_expenses": ("GET", "/expenses", "Expenses of some days."),
    "profit_and_loss": ("GET", "/profit", "Income, costs and profit of some days."),
    "gst_report": ("GET", "/gst", "GST collected and paid in some days."),
    "list_reports": ("GET", "/reports", "The reports there are, with their codes."),
    "run_report": ("GET", "/reports/view/{code}", "The rows of one report for some days."),
    "list_customers": ("GET", "/customers", "Guests in the customer list."),
    "list_coupons": ("GET", "/vouchers", "Coupon codes."),
    "list_promotions": ("GET", "/happy-hours", "Happy hours."),
    "list_equipment": ("GET", "/equipment", "Machines and when they are due for service."),
}  # fmt: skip
FOR_US = {"key", "approver_id", "pin"}  # `key` makes a second try harmless; the others let somebody else sign, which only happens at a screen
NO_MONEY = {"create_order": {"method", "reference", "total"}}  # it is paid at the till


def operation(name):
    """The call behind a tool, as our own API knows it."""
    from restroflow.api import api  # it gathers all parts, this one too

    method, address, _ = TOOLS[name]
    return next(one for _, part in api._routers if address in part.path_operations for one in part.path_operations[address].operations if method in one.methods)


def takes(name):
    """What a call takes as JSON Schema: {"path" | "query" | "body": schema}."""
    shapes = {}
    for model in operation(name).models:
        data = model.model_fields.get("data")
        shapes[model.__ninja_param_source__] = (data.annotation if data else model).model_json_schema()
    return shapes


def tool(name):
    hidden = FOR_US | NO_MONEY.get(name, set())
    schema = {"type": "object", "properties": {}, "required": [], "$defs": {}, "additionalProperties": False}
    for shape in takes(name).values():
        schema["properties"] |= {one: what for one, what in shape["properties"].items() if one not in hidden}
        schema["required"] += [one for one in shape.get("required", []) if one not in hidden]
        schema["$defs"] |= shape.get("$defs", {})
    method, _, about = TOOLS[name]
    return {
        "name": name, "title": name.replace("_", " ").capitalize(), "description": about, "inputSchema": schema,
        "annotations": {"readOnlyHint": method == "GET", "destructiveHint": name.startswith(("delete", "cancel", "refund"))},
    }  # fmt: skip


def may(person, name):
    return all(not gate.any_of or any(person.can(right) for right in gate.any_of) for gate in operation(name).auth_callbacks)


class NotRight(Exception):
    """What the caller did wrong, in a sentence."""


def use(request, name, values):
    """Makes the call as this person, the way a screen would. Gives back whether it worked, and the answer."""
    method, address, _ = TOOLS[name]
    shapes = takes(name)
    known = {one for shape in shapes.values() for one in shape["properties"]} - FOR_US - NO_MONEY.get(name, set())
    if unknown := set(values) - known:
        raise NotRight(f"Not known here: {', '.join(sorted(unknown))}. This tool takes: {', '.join(sorted(known)) or 'nothing'}.")
    query, body = (
        {one: values[one] for one in shapes.get(place, {"properties": ()})["properties"] if values.get(one) is not None} for place in ("query", "body")
    )
    if "key" in shapes.get("body", {"properties": ()})["properties"]:
        body["key"] = str(uuid.uuid4())

    def piece(found):
        value = str(values.get(found[2], ""))
        if not re.fullmatch(r"[0-9]{1,18}" if found[1] else "[a-z0-9_-]{1,60}", value):
            raise NotRight(f"“{found[2]}” is missing or not right.")
        return value

    path, sent = "/api" + re.sub(r"\{(int:)?(\w+)\}", piece, address), json.dumps(body).encode()
    inner = WSGIRequest({
        **{key: value for key, value in request.META.items() if key not in ("HTTP_AUTHORIZATION", "HTTP_COOKIE")},
        "REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": urlencode({one: str(value) for one, value in query.items()}),
        "CONTENT_TYPE": "application/json", "CONTENT_LENGTH": str(len(sent)), "wsgi.input": BytesIO(sent),
    })  # fmt: skip
    inner.user, inner.session, inner.through = request.key.person, SessionStore(), request.key.name
    view, args, more = resolve(path)
    answer = view(inner, *args, **more)
    found = json.loads(answer.content)
    if answer.status_code >= 400:
        return False, {"message": found["message"], "fields": found["fields"]}
    if method != "GET":
        bump()
    return True, found


# ---------------------------------------------------------------- the protocol


class Refused(Exception):
    def __init__(self, status, code, message, **data):
        self.status, self.error = status, {"code": code, "message": message, **({"data": data} if data else {})}


def by_key(request):
    """The key, and with it the person. An account that is off, or that has to choose a password first, opens nothing."""
    now = timezone.now()
    secret = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    key = PersonalKey.objects.select_related("person").filter(secret_hash=hashed(secret), revoked_at=None).first()
    if not key or not key.person.is_active or key.person.must_change_password:
        raise Refused(401, -32000, "This key is wrong or was revoked.")
    if limits.too_many(f"personal:{key.id}", A_MINUTE, timedelta(minutes=1)):
        raise Refused(429, -32000, f"At most {A_MINUTE} calls a minute.")
    limits.count(f"personal:{key.id}")
    if not key.used_at or key.used_at < now - timedelta(minutes=1):
        PersonalKey.objects.filter(pk=key.pk).update(used_at=now)
    return key


def same_header(request, name, value):
    if request.headers.get(name) != value:
        raise Refused(400, -32020, f"The header {name} is missing or says something else than the message.")


def answer_to(request, asked):
    method, params = asked.get("method"), asked.get("params") or {}
    version = (params.get("_meta") or {}).get("io.modelcontextprotocol/protocolVersion")
    if version:  # since 2026-07-28 every message says it itself, and there is no handshake
        same_header(request, "MCP-Protocol-Version", version)
        same_header(request, "Mcp-Method", method)
        if method == "tools/call":
            same_header(request, "Mcp-Name", params.get("name"))
    known, asked_for = (NEW, version) if version else (OLD, request.headers.get("MCP-Protocol-Version", OLD[-1]))
    if method != "initialize" and asked_for not in known:
        raise Refused(400, -32022, "Unsupported protocol version", supported=NEW + OLD, requested=asked_for)
    fresh = {"ttlMs": 60_000, "cacheScope": "private"}  # rights can change
    if method == "initialize":
        wanted = params.get("protocolVersion")
        return {"protocolVersion": wanted if wanted in OLD else OLD[0], "capabilities": {"tools": {}}, "serverInfo": SERVER, "instructions": ABOUT}
    if method == "server/discover":
        return {"supportedVersions": NEW + OLD, "capabilities": {"tools": {}}, "instructions": ABOUT, **fresh}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [tool(name) for name in TOOLS if may(request.key.person, name)], **fresh}
    if method != "tools/call":
        raise Refused(404, -32601, "Method not found")
    name, values = params.get("name"), params.get("arguments") or {}
    if name not in TOOLS or not may(request.key.person, name):
        raise Refused(200, -32602, f"Unknown tool: {name}")
    try:
        if not isinstance(values, dict):
            raise NotRight("The arguments have to be an object.")
        good, found = use(request, name, values)
    except NotRight as problem:
        good, found = False, {"message": str(problem)}
    text = json.dumps(found, ensure_ascii=False)
    return {"content": [{"type": "text", "text": text}], **({"structuredContent": found} if isinstance(found, dict) else {}), "isError": not good}


@router.api_operation(["POST"], "/mcp", auth=None)
def work_through_a_key(request):
    number = None
    try:
        if request.headers.get("Origin", settings.PUBLIC_URL) != settings.PUBLIC_URL:
            raise Refused(403, -32000, "This website may not work here.")
        request.key = by_key(request)
        try:
            asked = json.loads(request.body)
        except ValueError:
            raise Refused(400, -32700, "Parse error") from None
        if not isinstance(asked, dict) or not isinstance(asked.get("method"), str) or not isinstance(asked.get("params") or {}, dict):
            raise Refused(400, -32600, "Send one request at a time.")
        if "id" not in asked:
            return HttpResponse(status=202)  # a notification, such as the end of the handshake
        number = asked["id"]
        result = {"resultType": "complete", **answer_to(request, asked)}
        result["_meta"] = {"io.modelcontextprotocol/serverInfo": SERVER}
        return JsonResponse({"jsonrpc": "2.0", "id": number, "result": result})
    except Refused as refused:
        answer = JsonResponse({"jsonrpc": "2.0", "id": number, "error": refused.error}, status=refused.status)
        if refused.status == 401:
            answer["WWW-Authenticate"] = "Bearer"
        return answer
