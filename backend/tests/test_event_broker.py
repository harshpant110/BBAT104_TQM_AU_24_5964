from app.services.event_broker import (
    _QUEUE_SIZE,
    publish,
    subscribe,
    unsubscribe,
)


def test_publish_delivers_event_to_subscriber():
    subscriber = subscribe()

    try:
        publish("orders.changed")

        assert subscriber.get_nowait() == "orders.changed"
    finally:
        unsubscribe(subscriber)


def test_unsubscribe_stops_event_delivery():
    subscriber = subscribe()
    unsubscribe(subscriber)

    publish("orders.changed")

    assert subscriber.empty()


def test_full_queue_is_replaced_with_resync_notification():
    subscriber = subscribe()

    try:
        for _ in range(_QUEUE_SIZE):
            publish("orders.changed")

        publish("kitchen.changed")

        assert subscriber.qsize() == 1
        assert subscriber.get_nowait() == "system.resync"
    finally:
        unsubscribe(subscriber)
