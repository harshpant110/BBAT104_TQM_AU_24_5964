"""One message to many customers: by email, or by SMS and WhatsApp through another program."""

import logging
from datetime import timedelta
from urllib.parse import quote

from django.conf import settings
from django.core import signing
from django.core.mail import EmailMessage, get_connection
from django.db import transaction
from django.db.models import F
from django.shortcuts import get_object_or_404
from django.utils import timezone

from connections.models import Address
from people.access import Problem
from people.audit import record
from restaurant.models import Restaurant
from restroflow.clock import server_is_gone

from .models import Campaign, Letter, Recipient
from .records import AWAY, REGULAR, known, with_visits

log = logging.getLogger(__name__)
MOST_PEOPLE, PAUSE, AT_ONCE, MOST_TRIES = 500, timedelta(hours=1), 60, 3
Group, Way = Letter.Group, Letter.Way


def someone_sends():
    """Whether another program is told to send SMS and WhatsApp for us."""
    return Address.objects.filter(is_on=True, events__contains=["campaign.message"]).exists()


def people_in(group, way):
    """Who gets it, whoever came last first. Nobody who said no, and nobody without an address or a number."""
    rows = with_visits(known().filter(is_active=True, no_adverts=False)).exclude(**{"email" if way == Way.EMAIL else "phone": ""})
    match group:
        case Group.REGULAR:
            rows = rows.filter(visits__gte=REGULAR)
        case Group.AWAY:
            rows = rows.filter(last_visit__lt=timezone.now() - AWAY)
        case Group.BIRTHDAY:
            rows = rows.filter(birthday__month=timezone.localdate().month)
    return rows.order_by(F("last_visit").desc(nulls_last=True), "-id")


@transaction.atomic
def send_campaign(request, campaign_id):
    """Emails go out by the clock, some every minute. For SMS and WhatsApp the program that is told about it sends each one, see connections/messages.py."""
    campaign = get_object_or_404(Campaign.objects.select_for_update(), pk=campaign_id)
    if campaign.letters.filter(at__gt=timezone.now() - PAUSE).exists():
        raise Problem(409, "too_soon", "This campaign was sent less than an hour ago.")
    if campaign.way == Way.EMAIL and not settings.EMAIL_HOST:
        raise Problem(409, "no_email", "Email is not set up on this server (EMAIL_HOST).")
    if campaign.way != Way.EMAIL and not someone_sends():
        raise Problem(
            409,
            "no_sender",
            f"Sending {campaign.get_way_display()} needs a webhook subscribed to “campaign.message” (Settings > Webhooks), connected to your messaging service.",
        )
    ids = list(people_in(campaign.group, campaign.way).values_list("pk", flat=True)[: MOST_PEOPLE + 1])
    if not ids:
        raise Problem(409, "nobody", "No customers match this campaign yet.")
    if len(ids) > MOST_PEOPLE:
        raise Problem(409, "too_many", f"A campaign can reach at most {MOST_PEOPLE} customers at once. Choose a smaller audience.")
    letter = Letter.objects.create(
        campaign=campaign, group=campaign.group, way=campaign.way, subject=campaign.subject or campaign.name, text=campaign.text, by=request.user
    )
    Recipient.objects.bulk_create(Recipient(letter=letter, customer_id=pk, sent_at=None if campaign.way == Way.EMAIL else letter.at) for pk in ids)
    record(request, "letter_written", subject=campaign, to=letter.get_group_display(), people=len(ids), way=letter.get_way_display())
    return len(ids)


SALT = "restroflow.no-more-letters"


def stop_link(customer):
    return f"{settings.PUBLIC_URL}/no-more/{quote(signing.dumps(customer.id, salt=SALT))}"


def stop(token):
    """The link at the end of every email. It only stops the messages, so it never ends."""
    try:
        customer = known().filter(pk=signing.loads(token, salt=SALT)).first()
    except signing.BadSignature:
        customer = None
    if not customer:
        raise Problem(404, "bad_link", "This link is not right. Please ask us to stop the messages.")
    customer.no_adverts = True
    customer.save(update_fields=["no_adverts"])


def send_letters():
    """Runs every minute, some at a time, so a mail server is never flooded. What someone changed in the meantime counts."""
    if not settings.EMAIL_HOST:
        return 0
    waiting = Recipient.objects.filter(sent_at=None, tries__lt=MOST_TRIES, letter__way=Way.EMAIL).select_related("letter", "customer").order_by("id")[:AT_ONCE]
    if not waiting:
        return 0
    with get_connection() as mails:  # when the server cannot be reached it ends here, and nobody's tries are used up
        return send_some(waiting, mails)


def send_some(waiting, mails):
    sent, restaurant = 0, Restaurant.current()
    for to in waiting:
        guest = to.customer
        if guest.no_adverts or not guest.is_active or not guest.email:
            to.delete()
            continue
        # Counted before it is sent: a crash in between must not send the same message again and again.
        Recipient.objects.filter(pk=to.pk).update(tries=to.tries + 1)
        foot = "\n".join(line for line in (restaurant.name, restaurant.address, restaurant.phone) if line)
        text = f"{to.letter.text}\n\n{foot}\n\nYou get this as a guest of ours. If you want no more messages like this:\n{stop_link(guest)}"
        try:
            EmailMessage(to.letter.subject or f"News from {restaurant.name}", text, None, [guest.email], connection=mails).send()
        except Exception as error:  # a mail server can fail in many ways; the next round tries again
            log.exception("%s: an email could not be sent", to.letter)
            if server_is_gone(error):
                break
            continue
        Recipient.objects.filter(pk=to.pk).update(sent_at=timezone.now())
        sent += 1
    return sent
