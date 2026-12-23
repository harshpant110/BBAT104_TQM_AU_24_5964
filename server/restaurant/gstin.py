import re

SHAPE = re.compile(r"\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]")
DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def is_valid_gstin(value):
    """Checks the pattern and the last character, which is a checksum, so most typing mistakes are caught."""
    if not SHAPE.fullmatch(value):
        return False
    total = 0
    for position, character in enumerate(value[:14]):
        product = DIGITS.index(character) * (1 + position % 2)
        total += product // 36 + product % 36
    return DIGITS[(36 - total % 36) % 36] == value[14]
