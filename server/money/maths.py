"""How a bill is worked out. Plain arithmetic on whole paise: no database, so every rule here is easy to test.

1. Each dish: price times quantity, less its own discount.
2. Discounts on the whole bill are shared over the dishes, so each GST rate gets its fair part.
3. GST on the total of each rate, half CGST and half SGST (or all IGST). When the menu prices have GST inside, it is taken out of them instead,
   so the guest pays exactly the price on the menu.
4. A service charge, a percentage or a fixed amount, only when the guest agreed. It is a voluntary extra: no GST on it and not part of the sale.
5. The total, rounded to a whole rupee when the restaurant wants that.
"""

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal


def rounded(value):
    return int(Decimal(value).quantize(Decimal(1), ROUND_HALF_UP))


def part_of(amount, percent):
    return rounded(Decimal(amount) * Decimal(percent) / 100)


def share(total, weights):
    """Splits an amount in proportion to the weights. The parts always add up to the amount exactly."""
    whole = sum(weights)
    if not whole:
        return [0] * len(weights)
    parts = [total * weight // whole for weight in weights]
    by_remainder = sorted(range(len(weights)), key=lambda i: (-(total * weights[i] % whole), i))
    for i in by_remainder[: total - sum(parts)]:
        parts[i] += 1
    return parts


@dataclass
class Item:
    amount: int  # price times quantity
    rate: Decimal  # GST percent; 0 when the restaurant charges none
    discounts: list = field(default_factory=list)  # (percent or None, amount or None, the most it takes off or None)
    discount: int = 0  # worked out: this dish's own discounts
    taxable: int = 0  # worked out: after every discount


@dataclass
class Tax:
    rate: Decimal
    taxable: int
    cgst: int = 0
    sgst: int = 0
    igst: int = 0


@dataclass
class Result:
    items: list
    items_total: int
    discount: int
    bill_discounts: list  # what each whole-bill discount came to, in order
    item_discounts: list  # the same for each dish
    taxable: int
    gst_inside: int  # the GST that was in the prices already; 0 when it is added to them
    taxes: list
    service_charge: int
    rounding: int
    total: int

    def tax(self, name):
        return sum(getattr(tax, name) for tax in self.taxes)


def take_off(left, discounts):
    """Applies discounts one after another. Each percentage is of the starting amount, and it never goes below zero."""
    start, taken = left, []
    for percent, amount, *most in discounts:
        off = min(left, part_of(start, percent) if percent is not None else amount, *(m for m in most if m is not None))
        left -= off
        taken.append(off)
    return taken


def work_out(items, bill_discounts=(), *, split="cgst_sgst", service_percent=0, service_amount=0, round_to_rupee=False, inside=False):
    item_discounts = []
    for item in items:
        taken = take_off(item.amount, item.discounts)
        item_discounts.append(taken)
        item.discount = sum(taken)
    nets = [item.amount - item.discount for item in items]
    taken = take_off(sum(nets), bill_discounts)
    for item, net, part in zip(items, nets, share(sum(taken), nets), strict=True):
        item.taxable = net - part

    taxes, gst_inside = [], 0
    for rate in sorted({item.rate for item in items if item.rate}):
        same = [item for item in items if item.rate == rate]
        base = sum(item.taxable for item in same)
        whole = 100 + Decimal(rate) if inside else 100  # what the amount stands for, in percent of the value before GST
        if split == "igst":
            tax = Tax(rate, base, igst=rounded(base * Decimal(rate) / whole))
        else:
            half = rounded(base * Decimal(rate) / (2 * whole))
            tax = Tax(rate, base, cgst=half, sgst=half)
        if inside:
            within = tax.cgst + tax.sgst + tax.igst
            gst_inside, tax.taxable = gst_inside + within, base - within
            for item, part in zip(same, share(tax.taxable, [item.taxable for item in same]), strict=True):
                item.taxable = part
        taxes.append(tax)
    taxable = sum(item.taxable for item in items)

    eaten = taxable + gst_inside  # what the dishes cost after discounts
    service_charge = part_of(eaten, service_percent) + service_amount if eaten else 0
    exact = taxable + sum(tax.cgst + tax.sgst + tax.igst for tax in taxes) + service_charge
    total = rounded(Decimal(exact) / 100) * 100 if round_to_rupee else exact
    return Result(
        items=items,
        items_total=sum(item.amount for item in items),
        discount=sum(item.discount for item in items) + sum(taken),
        bill_discounts=taken,
        item_discounts=item_discounts,
        taxable=taxable,
        gst_inside=gst_inside,
        taxes=taxes,
        service_charge=service_charge,
        rounding=total - exact,
        total=total,
    )
