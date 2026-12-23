"""Field types shared by every API: trimmed, limited in length, and safe to store."""

from datetime import date
from decimal import Decimal
from typing import Annotated

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from pydantic import AfterValidator, BeforeValidator, Field, StringConstraints


def _no_nul(value):
    if "\0" in value:  # PostgreSQL cannot store this character
        raise ValueError("Remove the unusual character")
    return value


def _email(value):
    if value:
        try:
            validate_email(value)
        except ValidationError as error:
            raise ValueError(error.messages[0]) from None
    return value


def Limited(maximum, minimum=0, **more):
    return Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=minimum, max_length=maximum, **more),
        AfterValidator(_no_nul),
    ]


Name = Limited(120, 2)
Text = Limited(300)
Reason = Limited(300, 3)
Phone = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^(\+?[0-9][0-9 -]{6,18})?$")]
Email = Annotated[Limited(254), AfterValidator(_email)]
Username = Annotated[
    str,
    # Lower case first: the pattern below is checked before pydantic's own to_lower would apply.
    BeforeValidator(lambda value: value.strip().lower() if isinstance(value, str) else value),
    StringConstraints(pattern=r"^[a-z0-9][a-z0-9._-]{2,39}$"),
]
TypedUsername = Limited(40, to_lower=True)  # what someone types to sign in, right or wrong
Password = Annotated[str, StringConstraints(max_length=200), AfterValidator(_no_nul)]  # never trimmed
Day = Annotated[date, Field(ge=date(2020, 1, 1), le=date(2100, 1, 1))]

# Money is whole paise everywhere, so nothing is ever rounded by accident. The limit is ten lakh rupees.
Paise = Annotated[int, Field(ge=0, le=100_000_000, strict=True)]
SomePaise = Annotated[int, Field(ge=1, le=100_000_000, strict=True)]
Percent = Annotated[Decimal, Field(ge=0, le=100, max_digits=5, decimal_places=2)]
GstRate = Annotated[Decimal, Field(ge=0, le=50, max_digits=4, decimal_places=2)]
