import io
import zipfile
from datetime import timedelta

from PIL import Image

from office.models import Machine, PaperFile, Upkeep
from people.models import AuditEntry
from restaurant.models import Restaurant
from service.tests.base import ServiceTestCase

PDF = b"%PDF-1.7\n%nothing much\n"


def zipped(*names):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as file:
        for name in names:
            file.writestr(name, "x")
    return out.getvalue()


def png():
    out = io.BytesIO()
    Image.new("RGB", (4, 4)).save(out, "PNG")
    return out.getvalue()


class PaperCase(ServiceTestCase):
    def setUp(self):
        super().setUp()
        self.today = Restaurant.current().day_of()

    def upload(self, path, data, name, client=None):
        return (client or self.manager).post(f"/api/{path}?name={name}", data, content_type="application/octet-stream")


class MachineTests(PaperCase):
    def machine(self, **more):
        return self.ok(self.manager, "post", "equipment", {"name": "Tandoor", "place": "Kitchen", "service_days": 90, **more})["machines"][0]

    def test_the_next_service_follows_the_newest_one_and_late_ones_stand_out(self):
        machine = self.machine(last_service=str(self.today - timedelta(days=100)))
        self.assertEqual((machine["state"], machine["next_service"]), ("late", str(self.today - timedelta(days=10))))
        self.assertIn("Tandoor needs a service", [a["text"] for a in self.ok(self.manager, "get", "alerts")["alerts"] if a["kind"] == "machine"][0])
        body = {"day": str(self.today - timedelta(days=85)), "cost": 250000, "remark": "New burner"}
        machine = self.ok(self.manager, "post", f"equipment/{machine['id']}/services", body)["machines"][0]
        self.assertEqual((machine["state"], machine["services"][0]["cost"], machine["services"][0]["remark"]), ("soon", 250000, "New burner"))
        self.assertEqual([a for a in self.ok(self.manager, "get", "alerts")["alerts"] if a["kind"] == "machine"], [])
        machine = self.ok(self.manager, "post", f"equipment/{machine['id']}/services", {"day": str(self.today)})["machines"][0]
        self.assertEqual(machine["state"], "fine")

    def test_a_note_about_a_service_can_go_with_a_reason(self):
        machine = self.machine()
        self.assertEqual((machine["state"], machine["next_service"]), ("fine", None))  # nobody knows when the last one was
        self.no("check_fields", self.manager, "post", f"equipment/{machine['id']}/services", {"day": str(self.today + timedelta(days=1))})
        self.ok(self.manager, "post", f"equipment/{machine['id']}/services", {"day": str(self.today)})
        service = Upkeep.objects.get()
        self.assertEqual(self.call(self.manager, "post", f"equipment/services/{service.id}/remove", {"reason": ""}).status_code, 422)
        self.ok(self.manager, "post", f"equipment/services/{service.id}/remove", {"reason": "Wrong machine"})
        self.assertFalse(Upkeep.objects.exists())
        self.assertEqual(AuditEntry.objects.filter(action="service_removed").get().reason, "Wrong machine")

    def test_only_the_manager(self):
        for client in (self.owner, self.cashier):
            self.no("not_allowed", client, "get", "equipment")
            self.no("not_allowed", client, "get", "documents")
        self.ok(self.manager, "put", f"equipment/{self.machine()['id']}", {"name": "Tandoor", "is_active": False})
        self.assertFalse(Machine.objects.get().is_active)


class DocumentTests(PaperCase):
    def paper(self, **more):
        return self.ok(self.manager, "post", "documents", {"title": "Closing the kitchen", "kind": "instructions", "text": "Gas off.", **more})

    def test_a_text_with_files(self):
        paper = self.paper()
        for data, name, kind in (
            (PDF, "lease.pdf", "pdf"), (png(), "plan.png", "png"), ("Gas off, lights off.".encode(), "list.txt", "txt"),
            (zipped("[Content_Types].xml", "word/document.xml"), "letter.docx", "docx"), (zipped("xl/workbook.xml"), "prices.xlsx", "xlsx"),
            (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1....", "old.xls", "xls"), (PDF, "really-a-picture.png", "pdf"),
        ):  # fmt: skip
            response = self.upload(f"documents/{paper['id']}/files", data, name)
            self.assertEqual((response.status_code, response.json()["files"][-1]["kind"]), (200, kind), name)
        files = {file["name"]: file["id"] for file in self.ok(self.manager, "get", f"documents/{paper['id']}")["files"]}
        self.assertIn("really-a-picture.pdf", files)
        opened, saved = (self.manager.get(f"/api/documents/files/{files[name]}") for name in ("lease.pdf", "letter.docx"))
        self.assertEqual((opened.content, opened["Content-Type"]), (PDF, "application/pdf"))
        self.assertTrue(opened["Content-Disposition"].startswith("inline"))
        self.assertTrue(saved["Content-Disposition"].startswith("attachment"))
        self.assertEqual(self.cashier.get(f"/api/documents/files/{files['lease.pdf']}").status_code, 403)
        self.ok(self.manager, "delete", f"documents/files/{files['list.txt']}")
        self.ok(self.manager, "delete", f"documents/{paper['id']}")
        self.assertFalse(PaperFile.objects.exists())
        self.assertIn("lease.pdf", AuditEntry.objects.get(action="document_deleted").details["files"])

    def test_what_is_not_taken(self):
        paper = self.paper()
        for data, name in (
            (b"MZ\x90\x00\x03", "program.exe"), (b"", "empty.txt"), (b"<svg xmlns='x'>\0</svg>", "x.svg"), (b"PK\x03\x04broken", "x.docx"),
            (zipped("word/document.xml", "word/vbaProject.bin"), "macro.docx"), (zipped("evil.js"), "x.zip"), (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "x.msi"),
        ):  # fmt: skip
            response = self.upload(f"documents/{paper['id']}/files", data, name)
            self.assertEqual((response.status_code, response.json()["code"]), (422, "wrong_file"), name)
        # A web page is only ever a text to save, never a page of ours.
        self.upload(f"documents/{paper['id']}/files", b"<script>alert(1)</script>", "page.html")
        page = self.manager.get(f"/api/documents/files/{PaperFile.objects.get().id}")
        self.assertEqual((page["Content-Type"], page["Content-Disposition"].split(";")[0]), ("text/plain; charset=utf-8", "attachment"))
        for _ in range(9):
            self.assertEqual(self.upload(f"documents/{paper['id']}/files", PDF, "a.pdf").status_code, 200)
        self.assertEqual(self.upload(f"documents/{paper['id']}/files", PDF, "a.pdf").json()["code"], "too_many")

    def test_the_gst_certificate_is_for_the_owner(self):
        self.no("not_allowed", self.manager, "get", "gst-certificate")
        self.assertEqual(self.upload("gst-certificate", PDF, "gst.pdf").status_code, 403)
        self.assertEqual(self.upload("gst-certificate", b"just words", "gst.txt", self.owner).json()["code"], "wrong_file")
        self.assertEqual(self.upload("gst-certificate", PDF + b" " * 5 * 1024 * 1024, "gst.pdf", self.owner).json()["code"], "too_big")
        for name in ("old.pdf", "new.pdf"):
            self.assertEqual(self.upload("gst-certificate", PDF, name, self.owner).status_code, 200)
        self.assertEqual(self.ok(self.owner, "get", "gst-certificate")["file"]["name"], "new.pdf")
        file = PaperFile.objects.get()
        self.assertEqual(self.manager.get(f"/api/documents/files/{file.id}").status_code, 404)
        self.assertEqual(self.owner.get("/api/gst-certificate/file").content, PDF)
        self.ok(self.owner, "delete", "gst-certificate")
        self.assertFalse(PaperFile.objects.exists())
