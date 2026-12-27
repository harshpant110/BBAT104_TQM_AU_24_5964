"""What the server says to the staff has to be known to the screens, which translate it. The list is made from the code:
python restroflow/test_words.py > ../web/scripts/staff-texts.json, in this folder."""

import ast
import json
import re
from pathlib import Path

from django.test import SimpleTestCase

SERVER = Path(__file__).resolve().parent.parent
LIST = SERVER.parent / "web" / "scripts" / "staff-texts.json"
# Papers, files, emails and what only guests read stay English here; guests have scripts/guest-texts.json.
ELSEWHERE = re.compile(
    r"/(tests|migrations|management)/|/test_|money/pdf|/mail\.py|books/journal|restroflow/(settings|test)|restaurant/views|reports/tables"
    r"|guests/(api|kiosk|visitors)\.py|devices/(dots|commands)|/apps\.py|/demo/"
)
NOT_SAID = {
    "execute",
    "exception",
    "warning",
    "error",
    "info",
    "RunSQL",
    "compile",
    "sub",
    "HttpResponse",
    "stringWidth",
    "setFont",
    "getenv",
    "get",
    "uuid5",
    "locked",
    "opened",
    "pair",
    "Slip",
    "ImproperlyConfigured",
    "RawSQL",
    "check_password",
    "make_password",
}
CODE = re.compile(
    r"[<>\\\n]|SELECT|Content-|Cache-Control|Authorization|Accept-Ranges|User-agent|^https?://\S+$|no-store|^[A-Za-z]+-[A-Z][a-z]+$|^(Lax|Strict|Bearer|Regular|Bold|vapid)\b"
)


FROM_DJANGO = [
    "This password is too short. It must contain at least {n} characters.",
    "The password is too similar to the {what}.",
    "username",
    "full name",
    "email",
]


def name_of(node):
    if isinstance(node, ast.Call):
        if isinstance(node.func, ast.Attribute) and node.func.attr.startswith("get_"):
            return node.func.attr.removeprefix("get_").removesuffix("_display")
        return (
            name_of(node.args[0])
            if node.args and not isinstance(node.args[0], ast.Constant)
            else name_of(node.func.value)
            if isinstance(node.func, ast.Attribute)
            else "x"
        )
    if isinstance(node, ast.Attribute):
        return node.attr
    if isinstance(node, ast.Name):
        return node.id.lower().strip("_") or "x"
    if isinstance(node, ast.IfExp):
        return name_of(node.test)
    if isinstance(node, ast.Subscript):
        return node.slice.value if isinstance(node.slice, ast.Constant) and isinstance(node.slice.value, str) else name_of(node.value)
    for part in ("left", "value", "operand", "elt"):
        if hasattr(node, part):
            return name_of(getattr(node, part))
    return name_of(node.values[0]) if isinstance(node, ast.BoolOp) else "x"


def template(node):
    if isinstance(node, ast.Constant):
        return node.value
    seen, text = {}, ""
    for part in node.values:
        if isinstance(part, ast.Constant):
            text += part.value
            continue
        source, name = ast.unparse(part), re.sub(r"\W", "", name_of(part.value))
        if source not in seen:
            seen[source] = name if name not in seen.values() else name + str(len(seen) + 1)
        text += "{" + seen[source] + "}"
    return text


def said(tree):
    """Every sentence and every word with a capital, with what is filled in as {name}."""
    around = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}
    for node in ast.walk(tree):
        if not (isinstance(node, ast.JoinedStr) or isinstance(node, ast.Constant) and isinstance(node.value, str)):
            continue
        outer = around[node]
        if isinstance(outer, (ast.JoinedStr, ast.Expr)) or isinstance(outer, ast.FormattedValue) and outer.format_spec is node:
            continue
        if isinstance(outer, ast.Dict) and node in outer.keys or isinstance(outer, (ast.Subscript, ast.Compare)):
            continue
        call = outer
        while isinstance(call, (ast.IfExp, ast.BinOp, ast.Tuple, ast.List, ast.keyword, ast.Dict)):
            call = around[call]
        if isinstance(call, ast.Call) and (getattr(call.func, "attr", None) or getattr(call.func, "id", "")) in NOT_SAID:
            continue
        inside = isinstance(outer, (ast.IfExp, ast.FormattedValue)) and any(isinstance(up, ast.FormattedValue) for up in (outer, around[outer]))
        text = template(node).strip()
        words = re.sub(r"\{\w*\}", "", text)
        if CODE.search(text) or not (
            re.search(r"[A-Za-z]{2,}[,.]? [A-Za-z“(]|[A-Za-z]{2,}[^A-Za-z]* \{|\} [a-z]{2,}|\}'s [a-z]", text)
            or re.match(r"[A-Z][a-z]+", text)
            or inside
            and re.fullmatch(r"[a-z ]{3,}", words)
        ):
            continue
        yield text


def everything():
    found = set(FROM_DJANGO)
    for path in sorted(SERVER.rglob("*.py")):
        if not ELSEWHERE.search("/" + path.relative_to(SERVER).as_posix()):
            found.update(said(ast.parse(path.read_text(encoding="utf-8"))))
    return sorted(found)


class WordsTests(SimpleTestCase):
    def test_the_screens_know_what_the_server_says(self):
        known = set(json.loads(LIST.read_text(encoding="utf-8")))
        now = set(everything())
        self.assertEqual((sorted(now - known), sorted(known - now)), ([], []), "Make the list again, as this file says, and add the words in web/src/words.")


if __name__ == "__main__":
    print(json.dumps(everything(), ensure_ascii=False, indent=0))
