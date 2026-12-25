"""How each person arranged the dashboard. The figures on it are in desk.py."""

TOP = ["figures", "attention", "charts"]
CARDS = ["tables", "kitchen", "paid", "channels"]
DAYS = [7, 14, 30, 90]


def arranged(user):
    """Their own order. Parts that came later stand at the end, and ones that no longer exist are gone."""

    def order(name, known):
        mine = [part for part in user.home.get(name, []) if part in known]
        return mine + [part for part in known if part not in mine]

    days = user.home.get("days")
    return {
        "top": order("top", TOP), "cards": order("cards", CARDS),
        "hidden": [part for part in user.home.get("hidden", []) if part in TOP + CARDS], "days": days if days in DAYS else 14,
    }  # fmt: skip
