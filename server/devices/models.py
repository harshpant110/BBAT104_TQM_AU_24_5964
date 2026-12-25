"""Screens, printers and other devices in the restaurant."""

from django.db import models
from django.db.models import Q

from people.models import Staff
from service.models import Photo, Station, Table, Ticket, new_code


class CustomerScreen(models.Model):
    """The second screen at a till, turned to the guest. Whoever has its address sees what it shows, and nothing else."""

    name = models.CharField(max_length=60)
    code = models.CharField(max_length=32, unique=True, default=new_code)
    is_on = models.BooleanField(default=True)
    idle_seconds = models.PositiveSmallIntegerField(default=45)  # an order that nobody changes makes room for the adverts
    advert_seconds = models.PositiveSmallIntegerField(default=10)  # for a picture; a video plays to its end
    fills = models.BooleanField(default=False)  # pictures fill the screen, even when their edges are cut off
    seen_at = models.DateTimeField(null=True)  # when the screen last asked
    shows = models.JSONField(default=dict)  # what the till last sent, see screens.py
    shown_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["name", "id"]

    def __str__(self):
        return self.name


class Clip(models.Model):
    """A short video. Kept in the database, so a backup has everything."""

    class Kind(models.TextChoices):
        MP4 = "mp4", "video/mp4"
        WEBM = "webm", "video/webm"

    code = models.CharField(max_length=64, primary_key=True)  # hash of the file
    kind = models.CharField(max_length=4, choices=Kind)
    size = models.PositiveIntegerField()
    data = models.BinaryField()


class Advert(models.Model):
    """A picture or a video for the customer screens while nobody orders."""

    photo = models.ForeignKey(Photo, null=True, on_delete=models.PROTECT, related_name="+")
    clip = models.ForeignKey(Clip, null=True, on_delete=models.PROTECT, related_name="+")
    text = models.CharField(max_length=120, blank=True)  # a title for the list of the staff
    screen = models.ForeignKey(CustomerScreen, null=True, on_delete=models.CASCADE, related_name="adverts")  # empty: every screen
    first_day = models.DateField(null=True)
    last_day = models.DateField(null=True)
    position = models.PositiveSmallIntegerField(default=0)
    is_on = models.BooleanField(default=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [models.CheckConstraint(condition=Q(photo=None) ^ Q(clip=None), name="advert_is_one_thing")]


class Printer(models.Model):
    """A receipt printer."""

    class Way(models.TextChoices):
        NETWORK = "network", "On the network"
        USB = "usb", "By USB on the server"
        WINDOWS = "windows", "On a Windows computer"  # a small program there asks for what is to print
        PHONE = "phone", "By Bluetooth from a phone"  # the page of that phone asks

    name = models.CharField(max_length=60, unique=True)
    way = models.CharField(max_length=10, choices=Way)
    address = models.CharField(max_length=120, blank=True)  # 192.168.1.50:9100, /dev/usb/lp0, or its name in Windows
    paper = models.PositiveSmallIntegerField(default=80)  # millimetres
    for_tickets = models.BooleanField(default=False)
    stations = models.ManyToManyField(Station, related_name="+")  # none: the tickets of every station
    for_bills = models.BooleanField(default=False)
    for_kiosk = models.BooleanField(default=False)  # gives each guest at the kiosk their number on paper
    receipt_by_itself = models.BooleanField(default=False)
    has_drawer = models.BooleanField(default=False)
    is_on = models.BooleanField(default=True)
    code = models.CharField(max_length=32, unique=True, default=new_code)  # for the program on the Windows computer
    seen_at = models.DateTimeField(null=True)  # when that program or phone last asked
    fault = models.CharField(max_length=200, blank=True)  # until something is printed again
    fault_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["name", "id"]

    def __str__(self):
        return self.name


class PrintJob(models.Model):
    """One piece of paper, or one opening of the drawer. Its key makes sure that nothing is printed twice by itself."""

    class Kind(models.TextChoices):
        TICKET = "ticket", "Kitchen ticket"
        GONE = "gone", "Cancelled dishes"
        BILL = "bill", "Bill"
        NUMBER = "number", "Order number"
        SO_FAR = "so_far", "Bill so far"
        DRAWER = "drawer", "Cash drawer"
        TEST = "test", "Test print"
        SAMPLE = "sample", "Sample kitchen ticket"

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting"
        SENDING = "sending", "Being printed"
        DONE = "done", "Printed"
        UNSURE = "unsure", "Look if it came out"  # the connection broke halfway. It is never sent again by itself.
        DROPPED = "dropped", "Not needed any more"

    printer = models.ForeignKey(Printer, on_delete=models.CASCADE, related_name="jobs")
    key = models.CharField(max_length=80, unique=True)
    kind = models.CharField(max_length=10, choices=Kind)
    ticket = models.ForeignKey(Ticket, null=True, on_delete=models.CASCADE, related_name="jobs")
    bill = models.ForeignKey("money.Bill", null=True, on_delete=models.CASCADE, related_name="+")
    order = models.ForeignKey("service.Order", null=True, on_delete=models.CASCADE, related_name="+")
    copy = models.PositiveSmallIntegerField(default=0)  # 0: the first one
    dishes = models.JSONField(default=list)  # the lines that a slip about cancelled dishes names
    status = models.CharField(max_length=10, choices=Status, default=Status.WAITING)
    tries = models.PositiveSmallIntegerField(default=0)
    next_try_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True)
    missing = models.CharField(max_length=100, blank=True)  # letters that the printer could not print
    made_at = models.DateTimeField(auto_now_add=True)
    made_by = models.ForeignKey(Staff, null=True, on_delete=models.SET_NULL, related_name="+")  # empty: by itself

    class Meta:
        ordering = ["id"]
        indexes = [models.Index(fields=["printer", "id"], condition=Q(status__in=["waiting", "sending", "unsure"]), name="print_jobs_to_look_at")]


class Buzzer(models.Model):
    """What rings on a table when the food can be picked up."""

    class Way(models.TextChoices):
        ASKS = "asks", "Asks the server by itself"
        STATION = "station", "Hangs on a base station"

    table = models.OneToOneField(Table, null=True, on_delete=models.PROTECT, related_name="buzzer")
    name = models.CharField(max_length=60, blank=True)
    number = models.CharField(max_length=20, blank=True)  # printed on it
    way = models.CharField(max_length=10, choices=Way)
    address = models.CharField(max_length=140, blank=True)  # of its base station: 192.168.1.60:80/ring
    code = models.CharField(max_length=32, unique=True, default=new_code)  # it shows this, and messages to a base station are signed with it
    is_on = models.BooleanField(default=True)
    seen_at = models.DateTimeField(null=True)
    calls = models.PositiveIntegerField(default=0)  # so the device knows a new call from the one it rang for
    called_at = models.DateTimeField(null=True)
    ring_until = models.DateTimeField(null=True)
    ticket = models.ForeignKey(Ticket, null=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["table__name", "id"]

    def __str__(self):
        own = " ".join(filter(None, (self.number, self.name)))
        return " ".join(filter(None, ("Buzzer", own, self.table_id and f"of table {self.table.name}")))
