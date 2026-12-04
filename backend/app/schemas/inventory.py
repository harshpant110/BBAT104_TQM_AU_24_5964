from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

SUPPORTED_BASE_UNITS = {"G", "ML", "PIECE"}


class IngredientCreate(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    category: str | None = Field(default=None, max_length=60)
    base_unit: str
    reorder_level: Decimal = Field(
        default=Decimal("0"), ge=0, max_digits=14, decimal_places=3
    )

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2:
            raise ValueError(
                "Ingredient name must contain at least 2 non-space characters"
            )
        return value

    @field_validator("category")
    @classmethod
    def normalize_category(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @field_validator("base_unit")
    @classmethod
    def validate_base_unit(cls, value: str) -> str:
        value = value.strip().upper()
        if value not in SUPPORTED_BASE_UNITS:
            raise ValueError("base_unit must be G, ML, or PIECE")
        return value


class IngredientUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=150)
    category: str | None = Field(default=None, max_length=60)
    base_unit: str | None = None
    reorder_level: Decimal | None = Field(
        default=None, ge=0, max_digits=14, decimal_places=3
    )
    is_active: bool | None = None

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if len(value) < 2:
            raise ValueError(
                "Ingredient name must contain at least 2 non-space characters"
            )
        return value

    @field_validator("category")
    @classmethod
    def normalize_category(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @field_validator("base_unit")
    @classmethod
    def validate_base_unit(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip().upper()
        if value not in SUPPORTED_BASE_UNITS:
            raise ValueError("base_unit must be G, ML, or PIECE")
        return value


class IngredientResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    category: str | None
    base_unit: str
    reorder_level: Decimal
    is_active: bool
    on_hand_quantity: Decimal
    reserved_quantity: Decimal
    available_quantity: Decimal
