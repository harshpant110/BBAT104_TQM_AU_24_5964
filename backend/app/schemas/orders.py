from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class OrderItemCreate(BaseModel):
    menu_item_id: UUID
    quantity: int = Field(gt=0, le=100)
    discount: Decimal = Field(
        default=Decimal("0.00"),
        ge=0,
        max_digits=12,
        decimal_places=2,
    )
    variant_id: UUID | None = None
    addon_ids: list[UUID] = Field(default_factory=list, max_length=30)
    special_instructions: str | None = Field(default=None, max_length=500)


class OrderCreate(BaseModel):
    order_type: str
    table_session_id: UUID | None = None
    customer_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=1000)
    items: list[OrderItemCreate] = Field(min_length=1, max_length=50)


class OrderItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    menu_item_id: UUID
    item_name: str
    quantity: int
    unit_price: Decimal
    discount: Decimal
    special_instructions: str | None
    configuration: dict | None
    kitchen_status: str


class OrderResponse(BaseModel):
    id: UUID
    order_number: str
    table_session_id: UUID | None
    customer_id: UUID | None
    created_by: UUID | None
    order_type: str
    status: str
    notes: str | None
    items: list[OrderItemResponse]
    subtotal: Decimal
