# PDCA log and Poka-Yoke

[Documentation](../README.md) / Quality management

RestroFlow is improved in rounds of Plan, Do, Check and Act (the Deming cycle). Small rounds with a clear result are the Kaizen way: every round leaves the system a little better, and a test makes sure that it stays better.

![PDCA cycle](../assets/diagrams/pdca.svg)

## The rounds

| Round | Plan | Do | Check | Act |
| --- | --- | --- | --- | --- |
| **1. Correctness**<br>24 December 2026 | Read the whole server once more for flaws in money, timing and outside services | 32 corrections in payments, orders, stock, staff and reports | Each new test fails on the version before and passes on the new one | The tests run on every push; the rules went into the specification |
| **2. Clear screens**<br>24 and 25 December | Compare every screen and role with the earlier version, and list 70 points to improve | Layout, wording, colours and start pages for six roles | Walkthroughs in a real browser for every module | One set of parts and colours for all screens |
| **3. Several people, one computer**<br>25 December | An Owner, a Manager and a Cashier must work side by side | A sign-in of its own for each browser tab | A walkthrough with several tabs at once | The rule became part of the security design |
| **4. An appetising menu**<br>26 December | Every dish should be recognised at a glance | 60 photos, cut square, small and quick to load | Every dish of the example has its photo | One command assigns them, and the Manager can replace each one |
| **5. Measured usability**<br>27 December | Set targets for steps, speed and contrast | Measure eleven screens and all eight looks | All targets met, see [CTQ](ctq.md) | The figures are the starting line for the next round |

## One round in detail: two discounts at once

| Step | What happened |
| --- | --- |
| **Plan** | The audit showed that two waiting discounts together could pass the Owner's limit. Target: never, whatever the order of the decisions |
| **Do** | The limit is worked out again at the decision, with the bill locked, and once more when the bill is issued |
| **Check** | `test_two_requests_together_never_pass_the_owners_limits` fails before the change and passes after it; the full suite passes |
| **Act** | The same idea was used for refunds and deposits, and the rule was written into the [business rules](../design/business-rules.md) |

## Poka-Yoke: mistakes that cannot happen

Poka-Yoke means that the work itself is built so that a mistake is impossible or is seen at once.

| Possible mistake | What prevents it | Kind |
| --- | --- | --- |
| Pay is tapped twice | Each payment has a unique key and counts once | Impossible |
| A bill is deleted | There is no delete; the database refuses it | Impossible |
| A cashier approves the own request | The server refuses it | Impossible |
| Two parties get one table | The table is locked while it is given away | Impossible |
| GST is charged without registration | GST is off until the registration date counts | Impossible |
| A sold-out dish is ordered | Every menu shows it as sold out, and the server refuses it | Impossible |
| A wrong step in the kitchen | Only the next allowed step has a button | Impossible |
| A menu file has mistakes | Every line is shown and checked before it is saved | Seen at once |
| The till is short | The count is compared with the expected cash by a second person | Seen at once |
| An allergen is not known | It says unknown and never "free of" | Seen at once |
| A backup is damaged | It is restored and compared before it counts | Seen at once |
| A new call has no permission | A test fails until somebody has written down who may use it | Seen at once |

## TQM principles in the project

| Principle | Where it shows |
| --- | --- |
| **Customer focus** | 54 statements of 18 groups lead to every function: [Voice of the Customer](voice-of-customer.md) |
| **Process thinking** | The work is drawn before it is built: [SIPOC](sipoc.md), [flowcharts](../design/process-flowcharts.md) |
| **Facts, not opinions** | Targets and measured results: [CTQ](ctq.md), [test report](../testing/test-report.md) |
| **Prevention** | Risks are rated before they happen: [FMEA](fmea.md) |
| **Continuous improvement** | The rounds on this page |
| **Mistake-proofing** | The Poka-Yoke table above |
