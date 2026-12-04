from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class TableCreate(BaseModel):
    table_number: str = Field(min_length=1, max_length=20)
    capacity: int = Field(gt=0, le=100)
    location: str | None = Field(default=None, max_length=100)


class TableUpdate(BaseModel):
    table_number: str | None = Field(default=None, min_length=1, max_length=20)
    capacity: int | None = Field(default=None, gt=0, le=100)
    location: str | None = Field(default=None, max_length=100)
    is_active: bool | None = None


class TableResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    table_number: str
    capacity: int
    location: str | None
    status: str
    is_active: bool


class TableSessionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    table_id: UUID
    opened_by: UUID | None
    opened_at: datetime
    closed_at: datetime | None
    status: str
