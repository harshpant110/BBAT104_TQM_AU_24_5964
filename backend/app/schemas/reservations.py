from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class PublicReservationCreate(BaseModel):
    customer_name: str = Field(min_length=2, max_length=150)
    phone: str = Field(min_length=7, max_length=20)
    email: str | None = Field(default=None, max_length=255)
    start_time: datetime
    party_size: int = Field(gt=0, le=20)
    duration_minutes: int = Field(default=90, ge=30, le=240)
    table_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=1000)


class ReservationUpdate(BaseModel):
    status: str | None = None
    table_id: UUID | None = None
    start_time: datetime | None = None
    party_size: int | None = Field(default=None, gt=0, le=20)
    duration_minutes: int | None = Field(default=None, ge=30, le=240)
    notes: str | None = Field(default=None, max_length=1000)


class ReservationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    customer_id: UUID | None
    table_id: UUID | None
    start_time: datetime
    duration_minutes: int
    party_size: int
    status: str
    notes: str | None



class CustomerReservationCreate(BaseModel):
    start_time: datetime
    party_size: int = Field(gt=0, le=20)
    duration_minutes: int = Field(default=90, ge=30, le=240)
    table_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=1000)
