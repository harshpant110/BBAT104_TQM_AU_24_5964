# Fishbone diagrams

[Documentation](../README.md) / Quality management

A fishbone diagram (Ishikawa) collects the possible causes of a problem in groups, so that the correction goes to the cause and not to the symptom. Two problems were followed: errors in bills and payments, and screens that cost time.

## 1. Wrong or incomplete bill or payment

![Fishbone diagram of billing errors](../assets/diagrams/fishbone-billing.svg)

| Group | Main cause | Answer in RestroFlow |
| --- | --- | --- |
| **People** | Pay is pressed twice | Every payment has a unique key and counts once |
| | Request approved by its author | The server refuses an approval by the person who asked |
| **Process** | Two requests are decided at once | Limits are checked again at the decision, with the rows locked |
| | Dish cancelled after a discount | The limit is checked again when the bill is issued |
| **Software code** | Shares are rounded one by one | Shares are spread so that they always add up to the paisa |
| | One failed job stops the rest | Every payment, message and ticket is worked on alone |
| **Data** | GST status is not checked | An unregistered restaurant cannot charge GST |
| | Price copied to several places | One menu for staff, website, kiosk and table |
| **Infrastructure** | Connection breaks while paying | The device keeps the step and sends it once |
| | Provider stays silent | It is asked again for a day, and staff see the state |
| **Interface** | State of a refund is hidden | It stays visible on the bill |
| | Reason of a refusal is missing | Every refusal comes with a sentence that people understand |

### Five whys: a discount above the limit

1. **Why** did a bill get more discount than the Owner allows? Two requests were approved for the same bill.
2. **Why** were both approved? Each one alone was within the limit.
3. **Why** was the sum not seen? The limit was checked when a request was made, not when it was decided.
4. **Why** only then? The rule looked at one request and not at the whole bill.
5. **Root cause:** a limit must be checked at the last moment, with everything that counts together.

**Correction:** the limit is checked again at the decision and when the bill is issued. The test `test_two_requests_together_never_pass_the_owners_limits` keeps it that way.

## 2. Staff lose time on the screen

![Fishbone diagram of usability](../assets/diagrams/fishbone-usability.svg)

| Group | Main cause | Answer in RestroFlow |
| --- | --- | --- |
| **People** | New staff without training | Each role sees only its own screens and a start page with its next steps |
| | Different first languages | English and Hindi for staff, 20 languages for guests |
| **Process** | Too many steps for an order | Four taps from the table to the kitchen |
| | Searching paper for a booking | Reservation calendar by month, week and day |
| **Software code** | Old figures until a reload | Every screen follows changes by itself |
| | Typing lost on a reload | What was typed into a window survives |
| **Data** | Old bills are hard to find | Search and filters on orders, menu, guests, stock and reports |
| | Figures spread over pages | One dashboard with one revenue figure |
| **Infrastructure** | Small phone, large monitor | Every screen fits from 390 pixels upwards |
| | Glare and dim light | A light look and a dark look, one tap apart |
| **Interface** | One fixed look for all | Five themes in eight looks |
| | Low contrast | At least 5.2 : 1 for text and buttons |
