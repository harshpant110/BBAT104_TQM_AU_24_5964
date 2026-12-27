# CTQ: Critical to Quality

[Documentation](../README.md) / Quality management

A CTQ tree turns a general wish into requirements that can be measured. The wish here is restaurant work that is quick, clear and correct, the heart of quality goal Q03, Improve Usability.

![Critical-to-Quality tree](../assets/diagrams/ctq-tree.svg)

## Targets and results

| Driver | Requirement | Target | Result | How it is measured |
| --- | --- | --- | --- | --- |
| **Easy to use** | Few steps for a common task | 5 taps or fewer | **4 taps** | Waiter opens Dine-in Ordering, picks a table and a dish, and sends |
| | Comfortable to read | Contrast of 4.5 : 1 | **5.2 : 1 or better** | Text and buttons in all eight looks |
| | Quick to find | Search on five main lists | **5 of 5** | Orders, menu, guests, stock, reports |
| **Fast** | Screens open quickly | 2 seconds or less | **0.5 seconds at most** | Eleven main screens, eight times each |
| | The kitchen sees orders at once | 2 seconds or less | **0.6 seconds** | From the waiter's tap to the ticket on the kitchen screen |
| **Accurate** | Bills add up to the paisa | 0 differences | **0 differences** | Billing and GST tests |
| | A payment counts once | 0 duplicates | **0 duplicates** | Tests that send the same payment twice |
| **Safe** | Only permitted access | Every call | **566 of 566** | Test that compares the server with the permission list |
| | No lost records | Every copy proven | **Every copy** | Each backup is restored and compared |

![Time to open each screen](../assets/diagrams/page-times.svg)

All targets are met. The measurements are described in the [test report](../testing/test-report.md#measured-quality).
