"""Machines with their services, documents with their files, and the GST certificate."""

import io
import zipfile
from datetime import timedelta
from typing import Annotated, Literal

from django.db import transaction
from django.db.models import Count, Max
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.http import content_disposition_header
from ninja import Router, Schema
from PIL import Image
from pydantic import Field

from people.access import Problem, needs
from people.audit import changes, record
from people.fields import Day, Limited, Paise, Reason
from restaurant.models import Restaurant
from restaurant.words import rupees

from .models import Machine, Paper, PaperFile, Upkeep

router = Router()
KEEPS, OWNER = needs("keep_papers"), needs("edit_restaurant")
MOST_FILES, FILE_LIMIT, CERTIFICATE_LIMIT = 10, 10 * 1024 * 1024, 5 * 1024 * 1024

# ---------------------------------------------------------------- machines


def next_service(machine):
    """The day of the next service, from the newest one. `newest` comes with the query, see MACHINES."""
    last = max(filter(None, [machine.last_service, machine.newest]), default=None)
    return last, last + timedelta(days=machine.service_days) if last and machine.service_days else None


MACHINES = Machine.objects.annotate(newest=Max("services__day"))


def machine_dict(machine, today):
    last, due = next_service(machine)
    never = machine.service_days and not last
    return {
        "id": machine.id, "name": machine.name, "place": machine.place, "service_days": machine.service_days, "notes": machine.notes,
        "is_active": machine.is_active, "typed_service": machine.last_service, "last_service": last, "next_service": due,
        "state": "late" if never or (due and due < today) else "soon" if due and due <= today + timedelta(days=14) else "fine",
        "services": [{"id": s.id, "day": s.day, "cost": s.cost, "remark": s.remark, "by": s.by.full_name} for s in machine.services.all()],
    }  # fmt: skip


def office_alerts(user):
    if not user.can("keep_papers"):
        return []
    today = Restaurant.current().day_of()
    due = [(machine, next_service(machine)[1]) for machine in MACHINES.filter(is_active=True, service_days__isnull=False)]
    return [
        {"key": f"machine-{machine.id}-{day}", "kind": "machine", "text": f"{machine} needs a service since {day:%d %b}", "to": "/equipment"}
        for machine, day in due if day and day < today
    ]  # fmt: skip


@router.get("/equipment", auth=KEEPS)
def list_machines(request):
    today = Restaurant.current().day_of()
    rows = [machine_dict(machine, today) for machine in MACHINES.prefetch_related("services__by")]
    return {"today": today, "machines": sorted(rows, key=lambda row: (not row["is_active"], row["state"] != "late", str(row["next_service"] or "9"), row["name"]))}


class MachineIn(Schema):
    name: Limited(120, 2)
    place: Limited(80) = ""
    service_days: Annotated[int, Field(ge=1, le=3650)] | None = None
    last_service: Day | None = None
    notes: Limited(500) = ""
    is_active: bool = True


def save_machine(request, machine, data):
    if data.last_service and data.last_service > Restaurant.current().day_of():
        raise Problem(422, "check_fields", "Check the marked fields.", {"last_service": "This day is still to come."})
    new = data.dict()
    before = {field: getattr(machine, field) for field in new}
    for field, value in new.items():
        setattr(machine, field, value)
    machine.save()
    changed = changes(before, new)
    if changed:
        record(request, "equipment_changed", subject=machine, **{k: [None if v is None else str(v) for v in pair] for k, pair in changed.items()})
    return list_machines(request)


@router.post("/equipment", auth=KEEPS)
@transaction.atomic
def add_machine(request, data: MachineIn):
    return save_machine(request, Machine(), data)


@router.put("/equipment/{int:machine_id}", auth=KEEPS)
@transaction.atomic
def change_machine(request, machine_id: int, data: MachineIn):
    return save_machine(request, get_object_or_404(Machine.objects.select_for_update(), pk=machine_id), data)


class ServiceIn(Schema):
    day: Day
    cost: Paise = 0
    remark: Limited(300) = ""


@router.post("/equipment/{int:machine_id}/services", auth=KEEPS)
@transaction.atomic
def note_service(request, machine_id: int, data: ServiceIn):
    machine = get_object_or_404(Machine, pk=machine_id)
    if data.day > Restaurant.current().day_of():
        raise Problem(422, "check_fields", "Check the marked fields.", {"day": "This day is still to come."})
    Upkeep.objects.create(machine=machine, by=request.user, **data.dict())
    record(request, "machine_serviced", subject=machine, day=str(data.day), **({"cost": rupees(data.cost)} if data.cost else {}))
    return list_machines(request)


class WhyIn(Schema):
    reason: Reason


@router.post("/equipment/services/{int:service_id}/remove", auth=KEEPS)
@transaction.atomic
def remove_service(request, service_id: int, data: WhyIn):
    service = get_object_or_404(Upkeep.objects.select_related("machine"), pk=service_id)
    record(request, "service_removed", subject=service.machine, reason=data.reason, day=str(service.day), cost=rupees(service.cost))
    service.delete()
    return list_machines(request)


# ---------------------------------------------------------------- files

TYPES = {
    "pdf": "application/pdf", "jpg": "image/jpeg", "png": "image/png", "webp": "image/webp", "txt": "text/plain; charset=utf-8",
    "doc": "application/msword", "xls": "application/vnd.ms-excel",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}  # fmt: skip
PICTURES = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}


def kind_of(raw, ending):
    """What a file really is, from what is in it. The name counts only where the content cannot say."""
    if raw.startswith(b"%PDF-"):
        return "pdf"
    if raw.startswith(b"PK"):
        try:
            inside = zipfile.ZipFile(io.BytesIO(raw)).namelist()
        except zipfile.BadZipFile:
            return None
        if any(name.lower().endswith("vbaproject.bin") for name in inside):  # it can run programs
            return None
        return "docx" if "word/document.xml" in inside else "xlsx" if "xl/workbook.xml" in inside else None
    if raw.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):  # Word and Excel before 2007
        return ending if ending in ("doc", "xls") else None
    try:
        with Image.open(io.BytesIO(raw), formats=list(PICTURES)) as picture:
            picture.verify()
            return PICTURES[picture.format]
    except Exception:  # not a picture, or a broken one
        pass
    try:
        return "txt" if raw and "\0" not in raw.decode() else None
    except UnicodeDecodeError:
        return None


def keep_file(request, paper, name, limit, only=tuple(TYPES)):
    raw = request.read(limit + 1)
    if len(raw) > limit:
        raise Problem(413, "too_big", f"This file is over {limit // 1024 // 1024} MB.")
    stem, _, ending = name.rpartition(".")
    kind = kind_of(raw, ending.lower())
    if kind not in only:
        wanted = "a PDF or a picture" if len(only) < len(TYPES) else "a PDF, a picture, a text, or a Word or Excel file without macros"
        raise Problem(422, "wrong_file", f"Choose {wanted}.")
    return PaperFile.objects.create(paper=paper, name=f"{(stem or name)[:150]}.{kind}", kind=kind, size=len(raw), data=raw, by=request.user)


def file_dict(file):
    return {"id": file.id, "name": file.name, "kind": file.kind, "size": file.size, "by": file.by.full_name, "at": file.at}


def send_file(file):
    response = HttpResponse(bytes(file.data), content_type=TYPES[file.kind])
    # A PDF or a picture opens in the browser, everything else is only ever saved.
    response["Content-Disposition"] = content_disposition_header(file.kind not in ("pdf", "jpg", "png", "webp"), file.name)
    response["Cache-Control"] = "no-store"
    return response


# ---------------------------------------------------------------- documents


def paper_dict(paper):
    return {
        "id": paper.id, "title": paper.title, "kind": paper.kind, "kind_name": paper.get_kind_display(), "text": paper.text,
        "by": paper.changed_by.full_name, "at": paper.changed_at, "files": [file_dict(f) for f in paper.files.defer("data").select_related("by")],
    }  # fmt: skip


@router.get("/documents", auth=KEEPS)
def list_papers(request):
    found = Paper.objects.annotate(count=Count("files")).select_related("changed_by")
    return {
        "kinds": [{"code": code, "name": name} for code, name in Paper.Kind.choices],
        "documents": [
            {"id": p.id, "title": p.title, "kind": p.kind, "kind_name": p.get_kind_display(), "files": p.count, "has_text": bool(p.text), "by": p.changed_by.full_name, "at": p.changed_at}
            for p in found
        ],
    }  # fmt: skip


@router.get("/documents/{int:paper_id}", auth=KEEPS)
def read_paper(request, paper_id: int):
    return paper_dict(get_object_or_404(Paper.objects.select_related("changed_by"), pk=paper_id))


class PaperIn(Schema):
    title: Limited(160, 2)
    kind: Literal[tuple(Paper.Kind.values)]
    text: Limited(20000) = ""


def save_paper(request, paper, data):
    paper.title, paper.kind, paper.text, paper.changed_by = data.title, data.kind, data.text, request.user
    paper.save()
    record(request, "document_changed", subject=paper, kind=paper.get_kind_display())
    return paper_dict(paper)


@router.post("/documents", auth=KEEPS)
@transaction.atomic
def add_paper(request, data: PaperIn):
    return save_paper(request, Paper(), data)


@router.put("/documents/{int:paper_id}", auth=KEEPS)
@transaction.atomic
def change_paper(request, paper_id: int, data: PaperIn):
    return save_paper(request, get_object_or_404(Paper.objects.select_for_update(), pk=paper_id), data)


@router.delete("/documents/{int:paper_id}", auth=KEEPS)
@transaction.atomic
def delete_paper(request, paper_id: int):
    paper = get_object_or_404(Paper.objects.select_for_update(), pk=paper_id)
    record(request, "document_deleted", subject=paper, files=", ".join(paper.files.values_list("name", flat=True)))
    paper.delete()
    return {"deleted": True}


@router.post("/documents/{int:paper_id}/files", auth=KEEPS)
@transaction.atomic
def add_file(request, paper_id: int, name: Limited(200, 1)):
    paper = get_object_or_404(Paper.objects.select_for_update(), pk=paper_id)
    if paper.files.count() >= MOST_FILES:
        raise Problem(409, "too_many", f"A document has at most {MOST_FILES} files.")
    file = keep_file(request, paper, name, FILE_LIMIT)
    record(request, "document_changed", subject=paper, file_added=file.name)
    return paper_dict(paper)


@router.delete("/documents/files/{int:file_id}", auth=KEEPS)
@transaction.atomic
def delete_file(request, file_id: int):
    file = get_object_or_404(PaperFile.objects.defer("data").select_related("paper"), pk=file_id, paper__isnull=False)
    record(request, "document_changed", subject=file.paper, file_deleted=file.name)
    paper = file.paper
    file.delete()
    return paper_dict(paper)


@router.get("/documents/files/{int:file_id}", auth=KEEPS)
def open_file(request, file_id: int):
    return send_file(get_object_or_404(PaperFile, pk=file_id, paper__isnull=False))


# ---------------------------------------------------------------- the GST certificate


@router.get("/gst-certificate", auth=OWNER)
def read_certificate(request):
    file = PaperFile.objects.defer("data").select_related("by").filter(paper=None).first()
    return {"file": file and file_dict(file)}


@router.post("/gst-certificate", auth=OWNER)
@transaction.atomic
def save_certificate(request, name: Limited(200, 1)):
    Restaurant.objects.select_for_update().get()
    PaperFile.objects.filter(paper=None).delete()
    keep_file(request, None, name, CERTIFICATE_LIMIT, only=("pdf", *PICTURES.values()))
    record(request, "gst_certificate_changed")
    return read_certificate(request)


@router.delete("/gst-certificate", auth=OWNER)
@transaction.atomic
def delete_certificate(request):
    if PaperFile.objects.filter(paper=None).delete()[0]:
        record(request, "gst_certificate_changed", deleted=True)
    return {"file": None}


@router.get("/gst-certificate/file", auth=OWNER)
def open_certificate(request):
    return send_file(get_object_or_404(PaperFile, paper=None))
