from typing import Literal

from pydantic import BaseModel

KitchenItemStatus = Literal["ACCEPTED", "PREPARING", "READY", "SERVED", "CANCELLED"]


class KitchenStatusUpdate(BaseModel):
    status: KitchenItemStatus
