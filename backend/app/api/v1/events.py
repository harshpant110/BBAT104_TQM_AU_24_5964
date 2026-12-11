"""Authenticated server-sent event stream."""

import asyncio
from queue import Empty, Queue

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from app.api.dependencies import get_current_user
from app.models.domain import User
from app.services.event_broker import subscribe, unsubscribe

router = APIRouter(prefix="/events", tags=["Real-time Events"])


async def _event_stream(
    request: Request,
    subscriber: Queue[str],
):
    try:
        yield "retry: 3000\n\n"

        while not await request.is_disconnected():
            try:
                event_type = await asyncio.to_thread(
                    subscriber.get,
                    True,
                    15,
                )
                yield f"event: {event_type}\ndata: {{}}\n\n"
            except Empty:
                yield ": keep-alive\n\n"
    finally:
        unsubscribe(subscriber)


@router.get("/stream")
async def stream_events(
    request: Request,
    current_user: User = Depends(get_current_user, scope="function"),
):
    # Authentication is completed before streaming starts. Function scope
    # ensures the authentication dependency's database session is closed
    # before the long-lived response begins.
    _ = current_user

    subscriber = subscribe()

    return StreamingResponse(
        _event_stream(request, subscriber),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
