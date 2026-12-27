"""Draws the quality charts of the documentation from the CSV files beside it.

    pip install matplotlib
    python docs/assets/source/charts.py

Each chart is an SVG in docs/assets/diagrams. Change a CSV and run it again.
"""

import csv
from collections import Counter
from pathlib import Path

import matplotlib

matplotlib.use("svg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch, Polygon, Wedge

HERE = Path(__file__).parent
OUT = HERE.parent / "diagrams"
INK, SOFT, LINE, PAPER = "#1b1b22", "#5b5b66", "#dcdce4", "#ffffff"
VIOLET, PALE, ORANGE, SAND, TEAL, MINT = "#5b3fd6", "#ece8fd", "#c2570c", "#fdeede", "#0f766e", "#dcf3ef"
POINTS = {"Critical": 9, "Major": 3, "Minor": 1}
plt.rcParams.update({"font.family": ["Inter", "DejaVu Sans"], "text.color": INK, "axes.labelcolor": SOFT, "xtick.color": INK, "ytick.color": SOFT, "svg.hashsalt": "restroflow", "axes.edgecolor": LINE})


def table(name):
    with open(HERE / "data" / f"{name}.csv", newline="") as file:
        return list(csv.DictReader(file))


def save(figure, name):
    figure.savefig(OUT / f"{name}.svg", facecolor=PAPER, metadata={"Date": None})
    plt.close(figure)


def heading(figure, title, about):
    inches = figure.get_figheight()
    figure.text(0.03, 1 - 0.42 / inches, title, fontsize=17, fontweight="bold", va="center")
    figure.text(0.03, 1 - 0.76 / inches, about, fontsize=10.5, color=SOFT, va="center")


def canvas(wide, high, title, about):
    figure = plt.figure(figsize=(wide, high))
    heading(figure, title, about)
    axes = figure.add_axes((0, 0, 1, 1))
    axes.set(xlim=(0, wide), ylim=(0, high))
    axes.axis("off")
    return figure, axes


def box(axes, x, y, wide, high, text="", fill=PALE, edge=VIOLET, ink=INK, size=10, bold=False, align="center", line=1.2, gap=1.35):
    axes.add_patch(FancyBboxPatch((x, y), wide, high, boxstyle="round,pad=0,rounding_size=0.09", facecolor=fill, edgecolor=edge, linewidth=line))
    at = x + wide / 2 if align == "center" else x + 0.14
    axes.text(at, y + high / 2, text, ha=align, va="center", fontsize=size, color=ink, fontweight="bold" if bold else "normal", linespacing=gap)


def arrow(axes, start, end, colour=SOFT, line=1.4):
    axes.add_patch(FancyArrowPatch(start, end, arrowstyle="-|>", mutation_scale=12, color=colour, linewidth=line, shrinkA=0, shrinkB=0))


def pareto(counts, name, title, about, unit):
    """Bars and the running share use one scale: the top of the axis is the total, which is 100 %."""
    ordered = sorted(counts.items(), key=lambda pair: -pair[1])
    names, values = [k for k, _ in ordered], [v for _, v in ordered]
    total, running, sums = sum(values), 0, []
    for value in values:
        running += value
        sums.append(running)
    vital = next(i for i, value in enumerate(sums) if value / total >= 0.8) + 1
    figure = plt.figure(figsize=(12, 6.6))
    heading(figure, title, about)
    axes = figure.add_axes((0.07, 0.16, 0.86, 0.66))
    axes.bar(range(len(values)), values, width=0.62, color=[VIOLET if i < vital else "#b9b4cf" for i in range(len(values))], zorder=2)
    axes.plot(range(len(values)), sums, color=ORANGE, linewidth=2, marker="o", markersize=8, markeredgecolor=PAPER, markeredgewidth=2, zorder=3)
    axes.axhline(total * 0.8, color=SOFT, linewidth=1, linestyle=(0, (4, 4)), zorder=1)
    axes.text(-0.46, total * 0.8 + total * 0.012, "80 % line", fontsize=9.5, color=SOFT)
    for i, (value, done) in enumerate(zip(values, sums, strict=True)):
        axes.text(i, value + total * 0.012 if i else value / 2, str(value), ha="center", va="bottom" if i else "center", fontsize=11.5, fontweight="bold", color=INK if i else PAPER)
        axes.text(i - (0 if i else 0.12), done + total * 0.03, f"{done / total:.0%}", ha="center", fontsize=10.5, color=INK)
    axes.set(xlim=(-0.5, len(values) - 0.5), ylim=(0, total * 1.09), ylabel=unit)
    axes.set_xticks(range(len(names)), [n.replace(" and ", " and\n").replace("Outside services", "Outside\nservices").replace("Input validation", "Input\nvalidation").replace("Job isolation", "Job\nisolation") for n in names], fontsize=10.5)
    share = axes.secondary_yaxis("right", functions=(lambda v: v / total * 100, lambda p: p * total / 100))
    share.set_yticks(range(0, 101, 20), [f"{p} %" for p in range(0, 101, 20)])
    share.set_ylabel("Share of the total")
    for side in ("top", "right", "left"):
        axes.spines[side].set_visible(False)
        share.spines["right"].set_visible(False)
    axes.tick_params(length=0)
    share.tick_params(length=0, colors=SOFT)
    axes.grid(axis="y", color="#eeeef3", zorder=0)
    save(figure, name)
    return vital, sums[vital - 1] / total


def fishbone(name, title, about, problem, bones):
    """`bones`: six groups of four causes, three above the spine and three below."""
    figure, axes = canvas(15, 8.4, title, about)
    middle, head = 3.75, 12.25
    arrow(axes, (0.5, middle), (head, middle), INK, 3)
    axes.add_patch(Polygon([(head, middle + 1.15), (head + 2.45, middle + 0.85), (head + 2.45, middle - 0.85), (head, middle - 1.15)], closed=True, facecolor=ORANGE, edgecolor=ORANGE, joinstyle="round", linewidth=4))
    axes.text(head + 1.25, middle, problem, ha="center", va="center", color=PAPER, fontsize=13, fontweight="bold", linespacing=1.4)
    for i, (group, causes) in enumerate(bones.items()):
        up = 1 if i < 3 else -1
        foot = 4.3 + (i % 3) * 3.8
        top, reach = middle + up * 2.75, 1.25
        axes.plot([foot - reach, foot], [top, middle], color=VIOLET, linewidth=2.4, solid_capstyle="round")
        box(axes, foot - reach - 1.05, top - (0 if up > 0 else 0.46), 2.1, 0.46, group, VIOLET, VIOLET, PAPER, 11.5, True)
        for n, cause in enumerate(causes):
            y = top - up * (0.5 + n * 0.58)
            x = foot - reach * abs(y - middle) / 2.75
            axes.plot([x - 0.35, x], [y, y], color=SOFT, linewidth=1.2)
            axes.text(x - 0.42, y, cause, ha="right", va="center", fontsize=9.6)
    save(figure, name)


def risks():
    top = sorted(table("fmea"), key=lambda r: -int(r["rpn"]))[:12][::-1]
    figure = plt.figure(figsize=(12, 7.4))
    heading(figure, "FMEA: the twelve highest risks", "Risk Priority Number = Severity × Occurrence × Detection, before and after the control was built")
    axes = figure.add_axes((0.43, 0.09, 0.53, 0.72))
    for i, risk in enumerate(top):
        before, after = int(risk["rpn"]), int(risk["rpn2"])
        axes.plot([after, before], [i, i], color=LINE, linewidth=3, zorder=1)
        axes.scatter([before], [i], s=95, color=ORANGE, zorder=2)
        axes.scatter([after], [i], s=95, color=TEAL, zorder=2)
        axes.text(before + 8, i, str(before), va="center", fontsize=10.5)
        axes.text(after - 8, i, str(after), va="center", ha="right", fontsize=10.5)
    axes.set_yticks(range(len(top)), [f"{r['failure']}  ({r['id']})" for r in top], fontsize=10.5, color=INK)
    axes.axvline(200, color=SOFT, linewidth=1, linestyle=(0, (4, 4)), zorder=0)
    axes.text(203, -0.72, "high risk from 200", fontsize=9.5, color=SOFT)
    axes.scatter([], [], s=95, color=ORANGE, label="Before the control")
    axes.scatter([], [], s=95, color=TEAL, label="After the control")
    axes.legend(loc="lower right", bbox_to_anchor=(1, 1), ncols=2, frameon=False, fontsize=10.5)
    axes.set(xlim=(-12, 400), ylim=(-0.9, len(top) - 0.4), xlabel="Risk Priority Number")
    for side in ("top", "right", "left"):
        axes.spines[side].set_visible(False)
    axes.tick_params(length=0)
    axes.grid(axis="x", color="#eeeef3", zorder=0)
    save(figure, "fmea-rpn")


def times():
    rows = table("page-times")[::-1]
    figure = plt.figure(figsize=(12, 5.8))
    heading(figure, "Every main screen opens in under half a second", "Full page load in the browser, eight loads of each screen on the demo data (404 orders). The target is 2,000 ms.")
    axes = figure.add_axes((0.19, 0.1, 0.77, 0.66))
    for i, row in enumerate(rows):
        middle, slow = int(row["median_ms"]), int(row["slowest_ms"])
        axes.barh(i, middle, height=0.56, color=VIOLET, zorder=2, label="Median" if not i else None)
        axes.plot([middle, slow], [i, i], color=ORANGE, linewidth=2, zorder=3)
        axes.scatter([slow], [i], s=60, color=ORANGE, zorder=4, label="Slowest of eight" if not i else None)
        axes.text(slow + 9, i, f"{middle} / {slow} ms", va="center", fontsize=10.5)
    axes.set_yticks(range(len(rows)), [r["screen"] for r in rows], fontsize=11, color=INK)
    axes.set(xlim=(0, 600), xlabel="Milliseconds")
    axes.legend(loc="lower right", bbox_to_anchor=(1, 1), ncols=2, frameon=False, fontsize=10.5)
    for side in ("top", "right", "left"):
        axes.spines[side].set_visible(False)
    axes.tick_params(length=0)
    axes.grid(axis="x", color="#eeeef3", zorder=0)
    save(figure, "page-times")


def ctq():
    tree = [
        ("Easy to use", [("Few steps for a common task", "5 taps or fewer to send an order", "4 taps"), ("Comfortable to read", "Contrast of at least 4.5 : 1 in every look", "5.2 : 1 or better"), ("Quick to find", "Search on orders, menu, guests, stock, reports", "5 of 5")]),
        ("Fast", [("Screens open quickly", "2 seconds or less", "0.5 s at most"), ("Kitchen sees orders at once", "2 seconds or less", "0.6 s")]),
        ("Accurate", [("Bills add up to the paisa", "0 differences in the tests", "0 differences"), ("A payment counts once", "0 duplicates", "0 duplicates")]),
        ("Safe", [("Only permitted access", "Every call on the permission list", "566 of 566"), ("No lost records", "Every copy restored and compared", "Every copy")]),
    ]
    figure, axes = canvas(15, 8.6, "Critical-to-Quality tree", "From what people need, through quality drivers, to requirements that can be measured")
    for x, text in ((0.45, "NEED"), (3.35, "DRIVER"), (6.0, "REQUIREMENT"), (9.35, "TARGET"), (13.05, "RESULT")):
        axes.text(x, 7.42, text, fontsize=9.5, color=SOFT, fontweight="bold")
    y, step, root = 6.72, 0.74, (2.75, 3.75)
    box(axes, 0.45, 2.95, 2.3, 1.6, "Restaurant work\nthat is quick, clear\nand correct", VIOLET, VIOLET, PAPER, 11.5, True)
    for driver, needs in tree:
        middle = y - step * (len(needs) - 1) / 2 + 0.25
        axes.plot([root[0], 3.05, 3.05, 3.35], [root[1], root[1], middle, middle], color=LINE, linewidth=1.8)
        box(axes, 3.35, middle - 0.3, 1.95, 0.6, driver, PALE, VIOLET, INK, 11.5, True)
        for need, target, result in needs:
            axes.plot([5.3, 5.65, 5.65, 6.0], [middle, middle, y + 0.25, y + 0.25], color=LINE, linewidth=1.8)
            box(axes, 6.0, y, 3.05, 0.54, need, PAPER, "#c9c9d6", INK, 10)
            axes.plot([9.05, 9.35], [y + 0.25] * 2, color=LINE, linewidth=1.8)
            box(axes, 9.35, y, 3.4, 0.54, target, SAND, ORANGE, INK, 10)
            axes.plot([12.75, 13.05], [y + 0.25] * 2, color=LINE, linewidth=1.8)
            box(axes, 13.05, y, 1.6, 0.54, result, MINT, TEAL, INK, 10, True)
            y -= step
        y -= 0.12
    save(figure, "ctq-tree")


def sipoc():
    columns = [
        ("S", "Suppliers", ["Guests", "Manager and Chef", "Food suppliers", "Waiter", "Payment provider"]),
        ("I", "Inputs", ["Table QR code, booking\nor takeaway request", "Menu, prices, allergens,\nwhat is sold out", "Ingredients and packaging", "Dishes, notes, allergies,\nrequest for the bill", "Cash, UPI or card"]),
        ("P", "Process", ["1  Open the table or order", "2  Choose dishes, send\nthem to the kitchen", "3  Cook and mark ready", "4  Issue the GST bill", "5  Take the payment,\ncount the till"]),
        ("O", "Outputs", ["Order with a number", "Kitchen ticket at\neach station", "Served dish, stock\nmoved by recipe", "Bill without gaps\nin the numbers", "Paid bill, daily totals,\naudit entries"]),
        ("C", "Customers", ["Waiter", "Chef and kitchen staff", "Guests", "Guests and Cashier", "Owner and accountant"]),
    ]
    figure, axes = canvas(15, 7.2, "SIPOC: from the order to the payment", "The process that every quality goal of RestroFlow is measured on")
    colours = [(PALE, VIOLET), (SAND, ORANGE), (VIOLET, VIOLET), (SAND, ORANGE), (PALE, VIOLET)]
    for i, (letter, name, cells) in enumerate(columns):
        x, (fill, edge) = 0.45 + i * 2.86, colours[i]
        box(axes, x, 5.35, 2.62, 0.66, "", edge, edge)
        axes.text(x + 0.18, 5.68, letter, fontsize=19, fontweight="bold", color=PAPER, va="center")
        axes.text(x + 0.62, 5.68, name, fontsize=12.5, fontweight="bold", color=PAPER, va="center")
        for n, cell in enumerate(cells):
            y = 4.32 - n * 0.98
            box(axes, x, y, 2.62, 0.82, cell, fill, edge, PAPER if letter == "P" else INK, 10.2, letter == "P", line=1)
            if letter == "P" and n:
                arrow(axes, (x + 1.31, y + 0.98), (x + 1.31, y + 0.83), VIOLET, 1.6)
    save(figure, "sipoc")


def pdca():
    figure, axes = canvas(13, 7.6, "PDCA: how RestroFlow is improved", "The same four steps in every round, and what each round leaves behind for the next one")
    centre, radius = (3.95, 3.35), 2.65
    parts = [("PLAN", 90, 180, VIOLET, -1, 1), ("DO", 0, 90, ORANGE, 1, 1), ("CHECK", 270, 360, TEAL, 1, -1), ("ACT", 180, 270, "#3b3b4a", -1, -1)]
    for name, start, end, colour, across, up in parts:
        axes.add_patch(Wedge(centre, radius, start + 1.5, end - 1.5, width=1.45, facecolor=colour, edgecolor=PAPER, linewidth=2))
        axes.text(centre[0] + across * 1.36, centre[1] + up * 1.36, name, color=PAPER, fontsize=15, fontweight="bold", ha="center", va="center")
    axes.text(*centre, "Better\nevery round", ha="center", va="center", fontsize=13, fontweight="bold", linespacing=1.4)
    for degrees, spot in ((90, (centre[0] + 0.2, centre[1] + radius + 0.13)), (0, (centre[0] + radius + 0.13, centre[1] - 0.2)), (270, (centre[0] - 0.2, centre[1] - radius - 0.13)), (180, (centre[0] - radius - 0.13, centre[1] + 0.2))):
        axes.plot(*spot, marker=(3, 0, degrees + 180), markersize=11, color=INK)
    notes = [("Plan", "Read the requirement or the finding, name the cause,\nand set a target that can be measured.", VIOLET), ("Do", "Build the smallest safe change,\ntogether with the test that proves it.", ORANGE), ("Check", "Run the test on the version before and after,\nthen the full suite and the browser walkthroughs.", TEAL), ("Act", "Keep the test for every later change, write the rule down,\nand choose the next finding.", "#3b3b4a")]
    for i, (name, text, colour) in enumerate(notes):
        y = 5.05 - i * 1.42
        axes.add_patch(FancyBboxPatch((7.55, y), 0.08, 1.1, boxstyle="round,pad=0,rounding_size=0.04", facecolor=colour, edgecolor=colour))
        axes.text(7.85, y + 0.88, name, fontsize=13, fontweight="bold", va="center")
        axes.text(7.85, y + 0.36, text, fontsize=10.8, color=SOFT, va="center", linespacing=1.45)
    save(figure, "pdca")


def house():
    needs, roof = table("house-of-quality"), table("house-of-quality-roof")
    names = [r["requirement"][5:] for r in roof] + ["Automated tests and documents"]
    count, left, cell, low = len(names), 5.35, 0.5, 1.5
    top = low + cell * len(needs)
    figure, axes = canvas(16.6, 17.8, "House of Quality", "What people need (rows) against how the system answers it (columns). Filled circle 9 strong, ring 3 medium, dot 1 weak")
    weights = [float(n["relative_weight"]) * 100 for n in needs]
    for i, need in enumerate(needs):
        y = top - (i + 1) * cell
        if i % 2 == 0:
            axes.add_patch(plt.Rectangle((0.45, y), left + count * cell + 1.5 - 0.45, cell, facecolor="#f7f6fc", edgecolor="none"))
        axes.text(0.6, y + cell / 2, need["need"], fontsize=10, color=SOFT, va="center")
        axes.text(1.2, y + cell / 2, need["customer_need"], fontsize=10.8, va="center")
        axes.add_patch(plt.Rectangle((left + count * cell + 0.15, y + 0.13), weights[i] / 11 * 1.15, cell - 0.26, facecolor=ORANGE))
        axes.text(left + count * cell + 0.22 + weights[i] / 11 * 1.15, y + cell / 2, f"{weights[i]:.1f} %", fontsize=9.5, va="center")
        for n in range(count):
            value, spot = need[f"T{n + 1:02d}"], (left + (n + 0.5) * cell, y + cell / 2)
            if value == "9":
                axes.plot(*spot, "o", color=VIOLET, markersize=14)
            elif value == "3":
                axes.plot(*spot, "o", markerfacecolor=PAPER, markeredgecolor=VIOLET, markeredgewidth=2, markersize=11)
            elif value == "1":
                axes.plot(*spot, "o", color="#8e86b8", markersize=4)
    axes.text(left + count * cell + 0.15, top + 0.15, "Weight", fontsize=10, color=SOFT, fontweight="bold")
    for n in range(count + 1):
        axes.plot([left + n * cell] * 2, [low - 0.62, top + 3.4], color=LINE, linewidth=0.8)
    for i in range(len(needs) + 1):
        axes.plot([0.45, left + count * cell], [top - i * cell] * 2, color=LINE, linewidth=0.8)
    totals = [sum(w * float(need[f"T{n + 1:02d}"] or 0) for w, need in zip(weights, needs, strict=True)) for n in range(count)]
    best = sorted(totals, reverse=True)[:6]
    for n, name in enumerate(names):
        x = left + (n + 0.5) * cell
        axes.text(x, top + 0.15, name, rotation=90, fontsize=10.3, ha="center", va="bottom")
        axes.text(x, low - 0.32, f"{totals[n]:.0f}", fontsize=10.5, ha="center", va="center", fontweight="bold" if totals[n] in best else "normal", color=ORANGE if totals[n] in best else INK)
    axes.text(0.6, low - 0.32, "Technical importance (six highest in orange)", fontsize=10.8, fontweight="bold", va="center")
    base = top + 3.4
    for a in range(count):
        for b in range(a + 1, count):
            x, y = left + (a + b + 1) / 2 * cell, base + (b - a) / 2 * cell
            axes.add_patch(Polygon([(x - cell / 2, y), (x, y + cell / 2), (x + cell / 2, y), (x, y - cell / 2)], closed=True, facecolor=PAPER, edgecolor=LINE, linewidth=0.8))
            mark = roof[a][f"T{b + 1:02d}"]
            if mark:
                axes.text(x, y - 0.02, mark, fontsize=9.5, ha="center", va="center", fontweight="bold", color={"++": VIOLET, "+": TEAL}.get(mark, ORANGE))
    axes.plot([left, left + count * cell / 2, left + count * cell, left], [base, base + count * cell / 2, base, base], color=INK, linewidth=1.6)
    axes.text(0.6, base + 1.5, "Roof: how the columns\naffect each other", fontsize=10.8, fontweight="bold", linespacing=1.4)
    for i, (mark, text, colour) in enumerate((("++", "strong support", VIOLET), ("+", "support", TEAL), ("−", "pull against each other", ORANGE))):
        axes.text(0.6, base + 1.1 - i * 0.36, mark, fontsize=12, color=colour, fontweight="bold")
        axes.text(1.1, base + 1.1 - i * 0.36, text, fontsize=10.5)
    save(figure, "house-of-quality")


def architecture():
    figure, axes = canvas(15, 8.8, "System architecture", "One server program, one database and five helpers, started together with one command")
    box(axes, 0.45, 6.35, 14.1, 1.3, "", "#f7f6fc", LINE)
    axes.text(0.65, 7.42, "PEOPLE AND DEVICES", fontsize=9.5, color=SOFT, fontweight="bold")
    for i, text in enumerate(("Staff app\nsix roles, any device", "Guest website\nmenu, booking, takeaway", "Table QR and NFC\norder from the phone", "Kiosk and\ncustomer screen", "Other software\nkeys, webhooks, MCP")):
        box(axes, 0.65 + i * 2.78, 6.47, 2.58, 0.78, text, PAPER, VIOLET, INK, 10.3)
    arrow(axes, (7.5, 6.33), (7.5, 5.88), VIOLET, 2)
    axes.text(7.72, 6.1, "HTTPS, one signed-in session for each tab", fontsize=9.8, color=SOFT, va="center")
    box(axes, 0.45, 2.25, 10.1, 3.6, "", PALE, VIOLET)
    axes.text(0.65, 5.58, "APP SERVER   Django 6 · Django Ninja · Gunicorn · Python 3.13", fontsize=10.5, color=VIOLET, fontweight="bold", va="center")
    box(axes, 0.65, 4.72, 9.7, 0.56, "Gate for every call:  session  →  CSRF  →  permission  →  own records only  →  checked input", VIOLET, VIOLET, PAPER, 10.6, True)
    groups = [("Front of house", "service · guests\ndevices · offline"), ("Money", "money · books\nreports"), ("Back of house", "stock · staffing\noffice"), ("People", "people · regulars\nphones"), ("Platform", "restaurant\nconnections · demo")]
    for i, (name, text) in enumerate(groups):
        x = 0.65 + i * 1.97
        box(axes, x, 3.28, 1.82, 1.28, "", PAPER, "#c9c2ee")
        axes.text(x + 0.91, 4.3, name, fontsize=10.5, fontweight="bold", ha="center", va="center")
        axes.text(x + 0.91, 3.78, text, fontsize=9.7, color=SOFT, ha="center", va="center", linespacing=1.4)
    box(axes, 0.65, 2.42, 9.7, 0.68, "One transaction for each action · every sensitive action goes to the audit log · a live counter tells all screens", PAPER, "#c9c2ee", INK, 10.2)
    box(axes, 10.85, 2.25, 3.7, 3.6, "", SAND, ORANGE)
    axes.text(11.05, 5.58, "HELPERS", fontsize=10.5, color=ORANGE, fontweight="bold", va="center")
    for i, text in enumerate(("clock     reminders, payments, releases", "printing  tickets and bills on paper", "phones    messages to staff phones", "backup    copies, restored and compared", "https     certificate for the domain")):
        name, about = text.split(None, 1)
        box(axes, 11.02, 4.82 - i * 0.6, 3.36, 0.5, "", PAPER, "#f0c9a6")
        axes.text(11.14, 5.07 - i * 0.6, name, fontsize=10, fontweight="bold", va="center")
        axes.text(11.97, 5.07 - i * 0.6, about, fontsize=8.7, color=SOFT, va="center")
    arrow(axes, (5.5, 2.23), (5.5, 1.62), VIOLET, 2)
    arrow(axes, (12.7, 2.23), (12.7, 1.62), ORANGE, 2)
    box(axes, 0.45, 0.4, 14.1, 1.2, "", MINT, TEAL)
    axes.text(0.65, 1.32, "DATABASE   PostgreSQL 18", fontsize=10.5, color=TEAL, fontweight="bold", va="center")
    axes.text(0.65, 0.8, "125 tables of the app in 15 modules   ·   33 triggers that keep bills, payments, counts and the audit log unchanged   ·   one live counter for all screens", fontsize=10.4, va="center")
    save(figure, "architecture")


def banner():
    figure = plt.figure(figsize=(14, 3.5), facecolor="#141418")
    axes = figure.add_axes((0, 0, 1, 1))
    axes.set(xlim=(0, 14), ylim=(0, 3.5))
    axes.axis("off")
    for i in range(7):
        axes.add_patch(Wedge((12.3, 0.4), 1.1 + i * 0.55, 0, 180, width=0.035, facecolor="#a18aff", alpha=0.42 - i * 0.05))
    axes.add_patch(FancyBboxPatch((0.75, 1.02), 1.46, 1.46, boxstyle="round,pad=0,rounding_size=0.32", facecolor="#d9660b", edgecolor="none"))
    axes.text(1.48, 1.72, "R", fontsize=52, fontweight="bold", color=PAPER, ha="center", va="center")
    axes.text(2.65, 2.08, "RestroFlow", fontsize=44, fontweight="bold", color="#f7f7fa", va="center")
    axes.text(2.69, 1.3, "Restaurant billing and management, from the first order to the last report", fontsize=15.5, color="#b9b9c6", va="center")
    figure.savefig(OUT / "banner.svg", facecolor="#141418", metadata={"Date": None})
    plt.close(figure)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    defects = table("defects")
    print(pareto(Counter(d["cause"] for d in defects), "pareto-frequency", "Pareto chart: how often each cause appeared", f"{len(defects)} defects found and corrected, grouped by root cause", "Defects"))
    impact = Counter()
    for defect in defects:
        impact[defect["cause"]] += POINTS[defect["severity"]]
    print(pareto(impact, "pareto-impact", "Pareto chart: three causes carry 80 % of the impact", "The same defects weighted by severity: critical 9, major 3, minor 1", "Severity points"))
    fishbone("fishbone-billing", "Fishbone diagram: errors in bills and payments", "Causes found in the code audit and the risk analysis, grouped by where they start", "Wrong or\nincomplete bill\nor payment", {
        "People": ["Pay is pressed twice", "Discount above the limit", "Wrong amount typed", "Request approved by its author"],
        "Process": ["Two requests decided at once", "Dish cancelled after a discount", "Money moved during a count", "Order changed after billing"],
        "Software code": ["Limit checked only once", "Shares rounded one by one", "One failed job stops the rest", "Odd message not refused"],
        "Data": ["Tax rate set on the wrong level", "Price copied to several places", "GST status not checked", "Prepared bill left open"],
        "Infrastructure": ["Connection breaks while paying", "Provider stays silent", "Mail server does not answer", "Disk fails without a copy"],
        "Interface": ["Balance not in view", "State of a refund hidden", "Payment page of an old order", "Reason of a refusal missing"],
    })
    fishbone("fishbone-usability", "Fishbone diagram: slow and unclear screens", "What makes restaurant software hard to use, the starting point for quality goal Q03", "Staff lose time\non the screen", {
        "People": ["New staff without training", "Different first languages", "Reading from a distance", "Several people at one screen"],
        "Process": ["Too many steps for an order", "Asking whether food is ready", "Searching paper for a booking", "Approval means walking away"],
        "Software code": ["Same screens for every role", "Old figures until a reload", "Long lists without search", "Typing lost on a reload"],
        "Data": ["Days hidden in a long list", "Figures spread over pages", "Old bills hard to find", "No default choices"],
        "Infrastructure": ["Weak Wi-Fi in the kitchen", "Small phone, large monitor", "Glare and dim light", "Slow page loads"],
        "Interface": ["One fixed look for all", "Low contrast", "Small buttons", "Unclear messages"],
    })
    for draw in (risks, times, ctq, sipoc, pdca, house, architecture, banner):
        draw()
