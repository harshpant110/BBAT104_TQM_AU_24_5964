from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class CategoryCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str | None = None
    display_order: int = 0


class CategoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    description: str | None = None
    display_order: int | None = None
    is_active: bool | None = None


class CategoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    description: str | None
    display_order: int
    is_active: bool


class MenuItemCreate(BaseModel):
    category_id: UUID
    name: str = Field(min_length=2, max_length=150)
    description: str | None = None
    price: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    is_available: bool = True


class MenuItemUpdate(BaseModel):
    category_id: UUID | None = None
    name: str | None = Field(default=None, min_length=2, max_length=150)
    description: str | None = None
    price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    is_available: bool | None = None
    is_active: bool | None = None


class AvailabilityUpdate(BaseModel):
    is_available: bool


class MenuItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    category_id: UUID
    name: str
    description: str | None
    price: Decimal
    is_available: bool
    is_active: bool


class MenuItemVariantCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    price: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    display_order: int = 0


class MenuItemVariantUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    is_available: bool | None = None
    display_order: int | None = None


class MenuItemVariantResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    menu_item_id: UUID
    name: str
    price: Decimal
    is_available: bool
    display_order: int


class MenuItemAddonGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    min_selections: int = Field(default=0, ge=0)
    max_selections: int = Field(default=1, ge=0)
    display_order: int = 0


class MenuItemAddonGroupUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    min_selections: int | None = Field(default=None, ge=0)
    max_selections: int | None = Field(default=None, ge=0)
    display_order: int | None = None
    is_active: bool | None = None


class MenuItemAddonGroupResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    menu_item_id: UUID
    name: str
    min_selections: int
    max_selections: int
    display_order: int
    is_active: bool


class MenuItemAddonCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    price: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    display_order: int = 0


class MenuItemAddonUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    price: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    is_available: bool | None = None
    display_order: int | None = None


class MenuItemAddonResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    group_id: UUID
    name: str
    price: Decimal
    is_available: bool
    display_order: int


class MenuItemAddonGroupWithAddonsResponse(MenuItemAddonGroupResponse):
    addons: list[MenuItemAddonResponse]


class MenuItemConfigurationResponse(BaseModel):
    item_id: UUID
    variants: list[MenuItemVariantResponse]
    addon_groups: list[MenuItemAddonGroupWithAddonsResponse]
