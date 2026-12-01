
# Reservation Lifecycle

## Overview

The reservation lifecycle allows customers and restaurant staff to
reserve tables for a specific date, time and party size.

The system evaluates availability, prevents conflicting bookings,
manages reservation states and integrates confirmed arrivals into
the existing dine-in table session workflow.

## Workflow

```mermaid
flowchart TD
    A[Customer or staff requests reservation] --> B[Select date time and party size]
    B --> C[Check reservation availability]
    C --> D{Available?}
    D -->|No| E[Offer alternative slots]
    E --> B
    D -->|Yes| F[Enter customer details]
    F --> G[Create reservation]
    G --> H[Reservation confirmed]
    H --> I{Customer arrives?}
    I -->|Yes| J[Check in]
    J --> K[Assign or confirm table]
    K --> L[Open table session]
    L --> M[Dine-in workflow]
    I -->|No| N[Late arrival or no-show handling]
    N --> O[Cancel or release reservation]
```

## Lifecycle Steps

1. Customer or staff initiates a reservation request.
2. Customer selects date, time and party size.
3. Backend calculates reservation availability.
4. System presents available options.
5. Customer or staff selects an available slot.
6. Customer details are entered or associated with an existing record.
7. Reservation is created and confirmed.
8. Staff manage reservations when necessary.
9. Customer arrives and is checked in.
10. Staff assign or confirm an appropriate table.
11. Reservation is associated with a table session.
12. The existing dine-in workflow takes over.

## Reservation Statuses

- PENDING
- CONFIRMED
- CHECKED_IN
- SEATED
- CANCELLED
- NO_SHOW
- COMPLETED

## Business Rules

- Reservation availability must be calculated server-side.
- Reservations must account for party size and table capacity.
- Conflicting reservations must be prevented.
- Reservation duration and cleaning buffer should be configurable.
- Late-arrival grace periods should be configurable.
- Staff overrides require appropriate permissions.
- Customer-facing reservation data must not expose other customers' information.
- Reservation confirmation does not automatically create a dining session.
- Check-in and seating are separate events.
- Seating associates the reservation with a dine-in table session.
- Cancellation and no-show handling must preserve reservation history.
- Availability must be revalidated during reservation confirmation.
- Concurrent reservation requests must not result in conflicting bookings.

## Integration

Reservations integrate with the table management and dine-in session
systems.

Upon seating, the reservation is associated with a table session and
the dine-in workflow takes over.

## Diagram Export

![Reservation Lifecycle](images/reservation-lifecycle.png)
