"""The arithmetic of a bill (CSH-014 to CSH-029)."""

import random
from decimal import Decimal

from django.test import SimpleTestCase

from money.maths import Item, share, work_out
from restaurant.words import percent, rupees

FIVE, EIGHTEEN = Decimal("5"), Decimal("18")


class MathsTests(SimpleTestCase):
    def test_a_plain_gst_bill(self):
        bill = work_out([Item(20000, FIVE), Item(9000, FIVE)])
        self.assertEqual((bill.taxable, bill.tax("cgst"), bill.tax("sgst"), bill.total), (29000, 725, 725, 30450))
        self.assertEqual(work_out([Item(29000, FIVE)], split="igst").tax("igst"), 1450)

    def test_two_rates_share_a_bill_discount_fairly(self):
        bill = work_out([Item(10000, FIVE), Item(30000, EIGHTEEN)], [(Decimal(10), None)])
        self.assertEqual([(t.rate, t.taxable, t.cgst) for t in bill.taxes], [(FIVE, 9000, 225), (EIGHTEEN, 27000, 2430)])
        self.assertEqual((bill.discount, bill.total), (4000, 36000 + 450 + 4860))

    def test_dish_discounts_come_before_bill_discounts(self):
        bill = work_out([Item(10000, Decimal(0), [(Decimal(50), None)]), Item(10000, Decimal(0))], [(Decimal(10), None), (None, 500)])
        self.assertEqual((bill.item_discounts, bill.bill_discounts), ([[5000], []], [1500, 500]))
        self.assertEqual((bill.discount, bill.total), (7000, 13000))

    def test_a_discount_never_goes_below_zero(self):
        bill = work_out([Item(5000, FIVE, [(None, 9000)])], [(Decimal(100), None)], service_percent=10)
        self.assertEqual((bill.discount, bill.total), (5000, 0))

    def test_rounding_to_a_rupee(self):
        self.assertEqual([(b.total, b.rounding) for b in (work_out([Item(p, Decimal(0))], round_to_rupee=True) for p in (10049, 10050, 10000))],
                         [(10000, -49), (10100, 50), (10000, 0)])  # fmt: skip

    def test_a_service_charge_is_not_taxed(self):
        bill = work_out([Item(10000, FIVE)], service_percent=10)
        self.assertEqual((bill.tax("cgst") * 2, bill.service_charge, bill.total), (500, 1000, 11500))

    def test_everything_always_adds_up(self):
        chance = random.Random(7)
        for _ in range(3000):
            items = [
                Item(chance.randint(0, 99999), chance.choice([Decimal(0), FIVE, EIGHTEEN, Decimal("12.5")]),
                     [(Decimal(chance.randint(0, 10000)) / 100, None)] if chance.random() < 0.3 else [])
                for _ in range(chance.randint(1, 9))
            ]  # fmt: skip
            off = chance.choice([[], [(None, chance.randint(1, 50000))], [(Decimal(chance.randint(1, 10000)) / 100, None)]])
            inside = chance.random() < 0.5
            bill = work_out(
                items, off, split=chance.choice(["igst", "cgst_sgst"]), service_percent=chance.choice([0, 5, Decimal("7.5")]),
                round_to_rupee=chance.random() < 0.5, inside=inside,
            )  # fmt: skip
            self.assertEqual(bill.items_total, bill.discount + bill.gst_inside + bill.taxable)
            self.assertEqual(bill.gst_inside, sum(bill.tax(n) for n in ("cgst", "sgst", "igst")) if inside else 0)
            self.assertEqual(sum(t.taxable for t in bill.taxes) + sum(i.taxable for i in items if not i.rate), bill.taxable)
            self.assertTrue(all(0 <= i.taxable <= i.amount for i in items))
            self.assertEqual(bill.total, bill.taxable + sum(bill.tax(n) for n in ("cgst", "sgst", "igst")) + bill.service_charge + bill.rounding)
            self.assertLessEqual(abs(bill.rounding), 50)

    def test_gst_inside_the_prices(self):
        bill = work_out([Item(10500, FIVE), Item(11800, EIGHTEEN), Item(5000, Decimal(0))], inside=True)
        self.assertEqual([(t.rate, t.taxable, t.cgst, t.sgst) for t in bill.taxes], [(FIVE, 10000, 250, 250), (EIGHTEEN, 10000, 900, 900)])
        self.assertEqual((bill.items_total, bill.gst_inside, bill.taxable, bill.total), (27300, 2300, 25000, 27300))
        self.assertEqual(work_out([Item(10500, FIVE)], split="igst", inside=True).tax("igst"), 500)
        odd = work_out([Item(9999, FIVE), Item(3333, FIVE)], [(Decimal(10), None)], inside=True)
        self.assertEqual((odd.total, sum(i.taxable for i in odd.items)), (13332 - 1333, odd.taxable))

    def test_sharing(self):
        self.assertEqual(share(100, [1, 1, 1]), [34, 33, 33])
        self.assertEqual(share(5, [0, 0]), [0, 0])

    def test_words(self):
        self.assertEqual([rupees(n) for n in (0, 5, 100000, 1234550, 100000000, -4900)],
                         ["₹0", "₹0.05", "₹1,000", "₹12,345.50", "₹10,00,000", "-₹49"])  # fmt: skip
        self.assertEqual([percent(Decimal(n)) for n in ("5.00", "2.5", "18", "10")], ["5%", "2.5%", "18%", "10%"])
