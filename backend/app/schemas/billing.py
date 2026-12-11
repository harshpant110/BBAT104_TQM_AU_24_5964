from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class BillCreate(BaseModel):
    order_id: UUID
    discount_amount: Decimal = Field(
        default=Decimal("0.00"),
        ge=0,
        max_digits=12,
        decimal_places=2,
    )
    # None means use the current configured restaurant default.
    # A supplied value is an explicit per-bill override.
    tax_rate_percent: Decimal | None = Field(
        default=None, ge=0, le=100,
        max_digits=5, decimal_places=2,
    )
    service_charge_type: Literal["NONE", "PERCENT", "FIXED"] = "NONE"
    service_charge_value: Decimal = Field(
        default=Decimal("0.00"), ge=0,
        max_digits=8, decimal_places=2,
    )
    custom_tax_name: str | None = Field(default=None, max_length=60)
    custom_tax_rate_percent: Decimal = Field(
        default=Decimal("0.00"), ge=0, le=100,
        max_digits=5, decimal_places=2,
    )

    @field_validator("custom_tax_name")
    @classmethod
    def clean_custom_tax_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value or None


class BillResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    bill_number: str
    order_id: UUID
    subtotal: Decimal
    tax_rate_percent: Decimal
    tax_amount: Decimal
    discount_amount: Decimal
    service_charge_type: str
    service_charge_value: Decimal
    service_charge_amount: Decimal
    custom_tax_name: str | None
    custom_tax_rate_percent: Decimal
    custom_tax_amount: Decimal
    rounding_adjustment: Decimal
    total_amount: Decimal
    status: str
    issued_at: datetime


class PaymentCreate(BaseModel):
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    method: Literal["CASH", "CARD", "UPI", "BANK_TRANSFER"]
    reference: str | None = Field(default=None, max_length=150)
    idempotency_key: str = Field(min_length=1, max_length=64)

    @field_validator("idempotency_key")
    @classmethod
    def validate_idempotency_key(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Idempotency key cannot be blank")
        return value


class RefundCreate(BaseModel):
    payment_id: UUID
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    reason: str = Field(min_length=1, max_length=500)
    idempotency_key: str = Field(min_length=1, max_length=64)

    @field_validator("reason", "idempotency_key")
    @classmethod
    def validate_nonblank_strings(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Value cannot be blank")
        return value


class RefundResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    payment_id: UUID
    amount: Decimal
    reason: str
    idempotency_key: str
    processed_by: UUID | None
    created_at: datetime


class PaymentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    bill_id: UUID
    amount: Decimal
    method: str
    status: str
    reference: str | None
    received_by: UUID | None
    paid_at: datetime
