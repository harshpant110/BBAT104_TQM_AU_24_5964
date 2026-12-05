from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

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


class RecipeIngredientInput(BaseModel):
    ingredient_id: UUID
    quantity: Decimal = Field(gt=0, max_digits=14, decimal_places=3)


class RecipeCreate(BaseModel):
    menu_item_id: UUID
    instructions: str | None = None
    ingredients: list[RecipeIngredientInput] = Field(min_length=1, max_length=100)

    @field_validator("instructions")
    @classmethod
    def clean_instructions(cls, value: str | None) -> str | None:
        return value.strip() or None if value is not None else None

    @field_validator("ingredients")
    @classmethod
    def unique_ingredients(cls, value: list[RecipeIngredientInput]):
        ids = [line.ingredient_id for line in value]
        if len(ids) != len(set(ids)):
            raise ValueError("An ingredient may appear only once in a recipe")
        return value


class RecipeUpdate(BaseModel):
    instructions: str | None = None
    is_active: bool | None = None

    @field_validator("is_active", mode="before")
    @classmethod
    def reject_null_is_active(cls, value: bool | None) -> bool:
        if value is None:
            raise ValueError("is_active cannot be null")
        return value

    @field_validator("instructions")
    @classmethod
    def clean_instructions(cls, value: str | None) -> str | None:
        return value.strip() or None if value is not None else None


class RecipeIngredientQuantityUpdate(BaseModel):
    quantity: Decimal = Field(gt=0, max_digits=14, decimal_places=3)


class RecipeIngredientResponse(BaseModel):
    id: UUID
    ingredient_id: UUID
    ingredient_name: str
    base_unit: str
    quantity: Decimal


class RecipeResponse(BaseModel):
    id: UUID
    menu_item_id: UUID
    menu_item_name: str
    instructions: str | None
    is_active: bool
    ingredients: list[RecipeIngredientResponse]


class StockMovementCreate(BaseModel):
    ingredient_id: UUID
    movement_type: Literal["PURCHASE_RECEIPT", "WASTAGE", "ADJUSTMENT"]
    quantity: Decimal = Field(max_digits=14, decimal_places=3)
    reference_type: str | None = Field(default=None, max_length=30)
    reference_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("reference_type", "notes")
    @classmethod
    def clean_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

    @model_validator(mode="after")
    def validate_movement_direction(self):
        if self.quantity == 0:
            raise ValueError("Movement quantity cannot be zero")
        if self.movement_type == "PURCHASE_RECEIPT" and self.quantity <= 0:
            raise ValueError("Purchase receipt quantity must be positive")
        if self.movement_type == "WASTAGE" and self.quantity >= 0:
            raise ValueError("Wastage quantity must be negative")
        return self


class StockMovementResponse(BaseModel):
    id: UUID
    ingredient_id: UUID
    ingredient_name: str
    base_unit: str
    movement_type: str
    quantity: Decimal
    reference_type: str | None
    reference_id: UUID | None
    notes: str | None
    created_by: UUID | None
    created_at: datetime
