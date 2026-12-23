"""The only code that changes what is in stock.

A Book is opened inside a transaction with every item it will touch. It locks them in one fixed order (always last: after
orders, bills, tills and purchases), works in memory, and writes everything at the end. So two people receiving goods at
once lose nothing, and something that cannot be done leaves no trace.

Three things always hold, and `check` in the tests proves them: an item's balance is the sum of its moves, and what its
places and its batches hold together is never more than that balance.
"""

from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.utils import timezone

from people.access import Problem
from restaurant.models import Restaurant

from .models import Batch, Item, Move, Place, Placed
from .units import shown

Kind = Move.Kind
ZERO = Decimal(0)


def money(value):
    return value.quantize(Decimal("0.01"), ROUND_HALF_UP)


def note_low(item):
    """Remembers since when an item is at its lowest amount, so that the message comes once."""
    is_low = item.is_active and item.lowest is not None and item.on_hand <= item.lowest
    if is_low != (item.low_since is not None):
        item.low_since = timezone.now() if is_low else None


class Book:
    def __init__(self, item_ids, by=None):
        assert transaction.get_connection().in_atomic_block
        self.by, self.day = by, Restaurant.current().day_of()
        # The lock comes first: only then are places and batches read as they are now.
        self.items = {item.id: item for item in Item.objects.select_for_update().filter(pk__in=set(item_ids)).order_by("id")}
        self.placed = {item_id: {} for item_id in self.items}
        for row in Placed.objects.filter(item__in=self.items):
            self.placed[row.item_id][row.place_id] = row
        self.batches = {item_id: [] for item_id in self.items}
        for batch in Batch.objects.filter(item__in=self.items, left__gt=0):
            self.batches[batch.item_id].append(batch)
        self.moves, self.changed = [], []

    def put(self, item_id, kind, amount, *, cost=None, place_id=None, batch=None, **links):
        """More stock. With a cost, the average cost moves; without one, it stays."""
        item = self.items[item_id]
        if cost is not None:
            before = max(item.on_hand, ZERO)
            known = before and item.cost is not None
            item.cost = ((before * item.cost + amount * cost) / (before + amount) if known else Decimal(cost)).quantize(Decimal("0.0001"), ROUND_HALF_UP)
        else:
            cost = item.cost
        item.on_hand += amount
        # If the balance was below zero, part of what came in is gone already.
        places = [(place_id, self._into_place(item, place_id, amount))] if place_id else []
        if batch:  # the one read under the lock; one that is not among them is new or used up
            batch.left = ZERO
            batch = next((b for b in self.batches[item_id] if b == batch), batch)
        batches = [(batch, self._into_batch(item, batch, amount))] if batch else []
        return self._write(item, kind, amount, cost, places, batches, links)

    def take(self, item_id, kind, amount, *, place_id=None, batch_id=None, cost=None, below_zero=False, **links):
        """Less stock. Only a sale may go below zero: everything that people type is checked. With a cost, the average moves back."""
        item = self.items[item_id]
        if amount > item.on_hand and not below_zero:
            raise Problem(409, "not_enough", f"Only {shown(max(item.on_hand, ZERO))} {item.unit} of {item} is in stock.")
        loose = max(item.on_hand, ZERO) - self._sum(self.placed[item_id].values(), "amount")
        if cost is not None:
            self._cost_without(item, amount, cost)
        item.on_hand -= amount
        places, batches = [], []
        if place_id:
            row = self.placed[item_id].get(place_id)
            if not row or row.amount < amount:
                place = Place.objects.get(pk=place_id)
                raise Problem(409, "not_enough_there", f"Only {shown(row.amount if row else ZERO)} {item.unit} of {item} is in {place}.")
            places = self._from_places([row], amount)
        elif amount > loose:  # first what has no place, then the usual place, then the others
            rows = sorted(self.placed[item_id].values(), key=lambda row: (row.place_id != item.place_id, row.place_id))
            places = self._from_places(rows, amount - loose)
        if batch_id:
            batch = next((b for b in self.batches[item_id] if b.id == batch_id), None)
            if not batch or batch.left < amount:
                raise Problem(409, "not_enough_there", f"Only {shown(batch.left if batch else ZERO)} {item.unit} is left of this batch of {item}.")
            batches = self._from_batches([batch], amount)
        else:
            batches = self._from_batches(self.batches[item_id], amount)  # the one to use first comes first
        return self._write(item, kind, -amount, item.cost if cost is None else cost, places, batches, links)

    def shift(self, item_id, amount, from_id, to_id, **links):
        """From one place to another. No place means "not placed". The total stays."""
        item = self.items[item_id]
        rows = self.placed[item_id]
        there = rows[from_id].amount if from_id in rows else ZERO
        if from_id is None:
            there = max(item.on_hand, ZERO) - self._sum(rows.values(), "amount")
        if amount > there:
            where = f"is in {Place.objects.get(pk=from_id)}" if from_id else "has no place yet"
            raise Problem(409, "not_enough_there", f"Only {shown(there)} {item.unit} of {item} {where}.")
        places = self._from_places([rows[from_id]], amount) if from_id else []
        if to_id:
            places.append((to_id, self._into_place(item, to_id, amount)))
        return self._write(item, Kind.MOVE, ZERO, item.cost, places, [], links)

    def back_out(self, move, **links):
        """Undoes one move with a new one that is its mirror image."""
        item, amount = self.items[move.item_id], -move.amount
        links = {"entry_id": move.entry_id, "order_line_id": move.order_line_id, "delivery_line_id": move.delivery_line_id} | links
        if move.amount > 0:
            made = move.batches[0][0] if move.batches else None
            if made and move.kind == Kind.MADE and next((b.left for b in self.batches[item.id] if b.id == made), ZERO) < move.amount:
                raise Problem(409, "used_already", f"Some of this {item} is sold or used already, so this cannot be undone.")
            if move.amount > item.on_hand:
                raise Problem(409, "not_enough", f"Only {shown(max(item.on_hand, ZERO))} {item.unit} of {item} is in stock, so this cannot be undone.")
            loose = item.on_hand - self._sum(self.placed[item.id].values(), "amount")
            if move.cost is not None:
                self._cost_without(item, move.amount, move.cost)
            item.on_hand -= move.amount
            first = {place_id for place_id, _ in move.places}
            there = [row for row in self.placed[item.id].values() if row.place_id in first]
            others = [row for row in self.placed[item.id].values() if row.place_id not in first]
            places = self._from_places(there, move.amount)
            rest = move.amount + self._sum_of(places) - loose
            if rest > 0:
                places += self._from_places(others, rest)
            own = [b for b in self.batches[item.id] if b.id == made]
            batches = self._from_batches(own + [b for b in self.batches[item.id] if b.id != made], move.amount)
        elif move.amount < 0:
            item.on_hand += amount
            alive = set(Place.objects.filter(pk__in=[place_id for place_id, _ in move.places], is_active=True).values_list("id", flat=True))
            places = [(place_id, self._into_place(item, place_id, -Decimal(change))) for place_id, change in move.places if place_id in alive]
            known = {b.id: b for b in self.batches[item.id]}
            batches = []
            for batch_id, change in move.batches:
                batch = known.get(batch_id) or Batch.objects.get(pk=batch_id)
                batches.append((batch, self._into_batch(item, batch, -Decimal(change))))
        else:  # moved between places: the way back
            source = next((place_id for place_id, change in move.places if Decimal(change) < 0), None)
            target = next((place_id for place_id, change in move.places if Decimal(change) > 0), None)
            size = max(abs(Decimal(change)) for _, change in move.places)
            return self.shift(item.id, size, target, source, **links)
        return self._write(item, move.kind, amount, move.cost, places, batches, links)

    def save(self):
        """Writes it all. Nothing is saved before, except new batches, which go when the transaction does."""
        for item in self.items.values():
            note_low(item)
        Item.objects.bulk_update(self.items.values(), ["on_hand", "cost", "low_since"])
        rows = [row for places in self.placed.values() for row in places.values()]
        Placed.objects.bulk_create([row for row in rows if row.pk is None])
        Placed.objects.bulk_update([row for row in rows if row.pk is not None and row in self.changed], ["amount"])
        Batch.objects.bulk_update({b.id: b for b in self.changed if isinstance(b, Batch)}.values(), ["left"])
        return Move.objects.bulk_create(self.moves)

    # ---- the parts

    @staticmethod
    def _cost_without(item, amount, cost):
        """The average cost as if this amount had never come in at that cost."""
        left = item.on_hand - amount
        if left > 0 and item.cost is not None:
            item.cost = max((item.on_hand * item.cost - amount * cost) / left, ZERO).quantize(Decimal("0.0001"), ROUND_HALF_UP)

    @staticmethod
    def _sum(rows, field):
        return sum((getattr(row, field) for row in rows), ZERO)

    @staticmethod
    def _sum_of(changes):
        return sum((change for _, change in changes), ZERO)

    def _into_place(self, item, place_id, amount):
        rows = self.placed[item.id]
        amount = min(amount, max(item.on_hand, ZERO) - self._sum(rows.values(), "amount"))
        if amount <= 0:
            return ZERO
        if place_id not in rows:
            rows[place_id] = Placed(item=item, place_id=place_id, amount=ZERO)
        else:
            self.changed.append(rows[place_id])
        rows[place_id].amount += amount
        return amount

    def _into_batch(self, item, batch, amount):
        amount = min(amount, max(item.on_hand, ZERO) - self._sum(self.batches[item.id], "left"))
        if amount <= 0:
            return ZERO
        batch.left += amount
        if batch not in self.batches[item.id]:
            self.batches[item.id].append(batch)
        self.changed.append(batch)
        return amount

    def _from_places(self, rows, amount):
        return self._use_up(rows, "amount", "place_id", amount)

    def _from_batches(self, rows, amount):
        return self._use_up(rows, "left", None, amount)

    def _use_up(self, rows, field, key, amount):
        changes = []
        for row in rows:
            used = min(getattr(row, field), amount)
            if used > 0:
                setattr(row, field, getattr(row, field) - used)
                self.changed.append(row)
                changes.append((getattr(row, key) if key else row, -used))
                amount -= used
        return changes

    def _write(self, item, kind, amount, cost, places, batches, links):
        move = Move(
            item=item, kind=kind, amount=amount, balance=item.on_hand, cost=cost, value=None if cost is None else money(amount * cost),
            places=[[place_id, str(change)] for place_id, change in places if change],
            batches=[[batch.id, str(change)] for batch, change in batches if change],
            day=self.day, by=self.by, **links,
        )  # fmt: skip
        self.moves.append(move)
        return move
