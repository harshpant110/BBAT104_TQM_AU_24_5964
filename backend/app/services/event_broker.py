"""Thread-safe in-process broker for lightweight real-time notifications."""

from queue import Empty, Full, Queue
from threading import Lock

_QUEUE_SIZE = 100

_lock = Lock()
_subscribers: set[Queue[str]] = set()


def subscribe() -> Queue[str]:
    """Register a subscriber and return its private event queue."""
    subscriber: Queue[str] = Queue(maxsize=_QUEUE_SIZE)

    with _lock:
        _subscribers.add(subscriber)

    return subscriber


def unsubscribe(subscriber: Queue[str]) -> None:
    """Remove a subscriber when its connection closes."""
    with _lock:
        _subscribers.discard(subscriber)


def publish(event_type: str) -> None:
    """Broadcast a lightweight invalidation event without blocking requests."""
    with _lock:
        subscribers = tuple(_subscribers)

    for subscriber in subscribers:
        try:
            subscriber.put_nowait(event_type)
        except Full:
            # Events carry no business data. Replace stale notifications
            # with one signal telling the client to reload current state.
            try:
                while True:
                    subscriber.get_nowait()
            except Empty:
                pass

            try:
                subscriber.put_nowait("system.resync")
            except Full:
                pass
