# Project report

[Documentation](../README.md) / Project

**Application of Total Quality Management to a restaurant billing and management system**

| | |
| --- | --- |
| **Course** | BBAT104, Fundamentals of Total Quality Management, session 2026-27 |
| **Student** | Harsh Pant |
| **Institute** | Amrapali Institute of Technology and Sciences, Haldwani |
| **System** | RestroFlow, Restaurant Billing System |
| **Quality goal** | Q03, Improve Usability |

## Abstract

Restaurants lose time and money through slow orders, wrong bills and records that nobody can check. This project applies Total Quality Management to that work and to the software that supports it. The needs of 18 groups of people were collected in 54 statements and turned into measurable requirements with a CTQ tree and a House of Quality. The process from the order to the payment was described with SIPOC and flowcharts. An FMEA rated 54 risks, and controls in the software lowered the total risk priority number from 8,577 to 1,896, or 77.9 %. A review of the code and the screens found 34 defects; Pareto and fishbone analysis led to their causes, and all were corrected with a test for each. The result, RestroFlow, serves six staff roles and the guests of a restaurant. A waiter sends an order in four taps, main screens open in half a second or less, and all 871 server tests pass.

**Keywords:** Total Quality Management, restaurant billing, usability, FMEA, Pareto, fishbone, PDCA

## 1. Introduction

### 1.1 Background

A restaurant is a chain of small steps under time pressure: seat the guests, take the order, cook, serve, bill, collect. Each step passes work to the next person. An order that is misread or a bill that is added up wrongly reaches the guest at once, so quality has to be built into the process.

### 1.2 Problem statement

With paper slips and simple billing programs, orders get lost between table and kitchen, bills are added up by hand, discounts are given without a record, stock is guessed, and the owner sees the figures days later. Programs that do more are often hard to learn for staff who change frequently.

### 1.3 Objectives

1. Make everyday work quick and easy to learn for every role.
2. Issue correct GST bills that cannot be changed afterwards.
3. Show each person exactly what their work needs.
4. Give the owner a true picture of the day at any moment.
5. Use TQM tools on real findings and measure the improvement.

### 1.4 Scope

One restaurant with dine-in, takeaway and bookings, from the guest's phone to the accountant's journal. The full list is in the [project scope](scope.md).

## 2. Review of concepts

| Concept | Meaning | Use in this project |
| --- | --- | --- |
| **Total Quality Management** | Quality is everybody's work, at every step, led by the customer | The frame of the whole project |
| **Deming, PDCA** | Improvement in rounds of Plan, Do, Check, Act | [Five rounds](../tqm/pdca.md) |
| **Juran, Pareto principle** | A few causes bring most of the trouble | [Three causes carry 80 % of the impact](../tqm/pareto.md) |
| **Ishikawa, fishbone** | Causes in groups, before a correction | [Billing and usability](../tqm/fishbone.md) |
| **Akao, QFD** | From the voice of the customer to technical answers | [House of Quality](../tqm/voice-of-customer.md#house-of-quality) |
| **Shingo, Poka-Yoke** | Make a mistake impossible or visible at once | [Twelve examples](../tqm/pdca.md#poka-yoke-mistakes-that-cannot-happen) |
| **FMEA** | Rate what can fail before it fails | [54 risks](../tqm/fmea.md) |

## 3. Method

```mermaid
flowchart TB
    subgraph P [Plan]
        direction LR
        a[Voice of the Customer] --> b[CTQ and House of Quality] --> c[SIPOC and flowcharts] --> d[SRS and design]
    end
    subgraph D [Do]
        direction LR
        e[Build] --> f[FMEA and code review] --> g[Defect log and checksheets]
    end
    subgraph C [Check]
        direction LR
        h[Pareto and fishbone] --> i[Correct and test] --> j[Measure]
    end
    subgraph A [Act]
        direction LR
        k[Keep the tests and rules] --> l[Choose the next round and plan again]
    end
    P --> D --> C --> A
```

### 3.1 Sources of data

| Data | Source |
| --- | --- |
| Needs | Requirement tracker with 372 role-wise entries; analysis of each role |
| Risks | FMEA with ratings by the project |
| Defects | Review of the whole server code and of the screens |
| Speed, steps, contrast | Measured on the running system with the example restaurant |
| Correctness | Automatic tests on a real database |

### 3.2 From needs to requirements

![Critical-to-Quality tree](../assets/diagrams/ctq-tree.svg)

### 3.3 The process

![SIPOC](../assets/diagrams/sipoc.svg)

### 3.4 Design

| Part | Document |
| --- | --- |
| Requirements | [SRS](srs.md) |
| Architecture | [System architecture](../design/system-architecture.md) |
| Data flow | [DFD, levels 0 to 2](../design/data-flow.md) |
| Database | [ER diagrams](../design/database-design.md) |
| Processes | [Twelve flowcharts](../design/process-flowcharts.md) |
| Screens | [User interface](../design/user-interface.md) |

## 4. Results and discussion

### 4.1 The application

RestroFlow has 15 modules, 126 database tables and 567 calls of the server, each with its permission. It covers ordering, kitchen, tables, bookings, billing, stock, staff, customers, accounting and reports.

![Dashboard](../assets/screenshots/dashboard.webp)

### 4.2 Analysis of causes

![Pareto chart](../assets/diagrams/pareto-impact.svg)

Three of seven causes carry 80 % of the impact: simultaneous actions, rules of calculation and records, and outside services. The fishbone diagram shows where they start.

![Fishbone diagram](../assets/diagrams/fishbone-billing.svg)

### 4.3 Risk before and after

![FMEA](../assets/diagrams/fmea-rpn.svg)

| | Before | After | Change |
| --- | ---: | ---: | ---: |
| **Sum of all RPN** | 8,577 | 1,896 | -77.9 % |
| **Risks of 200 points or more** | 11 | 0 | -100 % |
| **Highest RPN** | 360 | 96 | -73.3 % |

### 4.4 Key figures

| Figure | Target | Result |
| --- | --- | --- |
| Taps to send a simple order | 5 or fewer | **4** |
| Time to open a main screen | 2 s or less | **0.5 s at most** |
| Time until the kitchen sees an order | 2 s or less | **0.6 s** |
| Contrast of text and buttons | 4.5 : 1 | **5.2 : 1 or better** |
| Calls with a permission | All | **567 of 567** |
| Server tests passed | All | **871 of 871** |
| Defects corrected | All | **34 of 34** |

### 4.5 Before and after

| Step | Paper and simple billing | RestroFlow |
| --- | --- | --- |
| **Order** | Written, carried and read by somebody else | On the kitchen screen in 0.6 seconds |
| **Bill** | Added up by hand | Worked out by the server, with GST |
| **Discount** | Told across the counter | Limit, approval and record |
| **Till** | Counted by the cashier alone | Compared with the expected cash, approved by a second person |
| **Stock** | Guessed or counted once a month | Goes down with each paid dish |
| **Booking** | A book beside the phone | Calendar, the same for website and staff |
| **Figures** | At the end of the month | At any moment |

### 4.6 Quality goal Q03

All five features are built: dark mode, custom themes, dashboard, search filters and calendar. They are shown with pictures in [User interface and Q03](../design/user-interface.md).

## 5. Conclusion

### 5.1 Achievement of the objectives

| Objective | Result |
| --- | --- |
| **Quick and easy work** | Four taps for an order, a start page for each of six roles, two languages for staff |
| **Correct bills** | GST worked out by the server, bills locked in the database, credit notes for refunds |
| **The right view for each person** | 39 permissions, checked on every call |
| **A true picture of the day** | One revenue figure on the dashboard and in seven report groups |
| **TQM on real findings** | 54 risks, 34 defects and five PDCA rounds, all documented |

### 5.2 What TQM brought

The tools worked best together. The Voice of the Customer decided what matters, FMEA found the dangers early, Pareto showed where to begin, the fishbone led to the cause, and PDCA made sure that each correction stays. Every corrected defect left a test, so quality grows with each round.

### 5.3 Future scope

- A month view of the shift plan beside the reservation calendar
- Forecasts of sales and purchasing from the recorded history
- More guest languages and regional languages for staff
- Control charts for kitchen times, drawn from the live data

## References

**Books**

1. Besterfield, D. H., Besterfield-Michna, C., Besterfield, G. H., Besterfield-Sacre, M., Urdhwareshe, H. and Urdhwareshe, R. (2011). *Total Quality Management*. Pearson.
2. Deming, W. E. (1986). *Out of the Crisis*. MIT Center for Advanced Engineering Study.
3. Ishikawa, K. (1986). *Guide to Quality Control*. Asian Productivity Organization.
4. Juran, J. M. and Godfrey, A. B. (1999). *Juran's Quality Handbook*. McGraw-Hill.
5. Akao, Y. (1990). *Quality Function Deployment: Integrating Customer Requirements into Product Design*. Productivity Press.
6. Shingo, S. (1986). *Zero Quality Control: Source Inspection and the Poka-Yoke System*. Productivity Press.

**Web**

7. World Wide Web Consortium. *Web Content Accessibility Guidelines (WCAG) 2.2*. <https://www.w3.org/TR/WCAG22/>
8. Django Software Foundation. *Django documentation*. <https://docs.djangoproject.com/>
9. The PostgreSQL Global Development Group. *PostgreSQL documentation*. <https://www.postgresql.org/docs/>

## Abbreviations

| Short | Meaning |
| --- | --- |
| **CTQ** | Critical to Quality |
| **DFD** | Data Flow Diagram |
| **FMEA** | Failure Mode and Effects Analysis |
| **GST** | Goods and Services Tax |
| **KDS** | Kitchen Display System |
| **PDCA** | Plan, Do, Check, Act |
| **QFD** | Quality Function Deployment |
| **RPN** | Risk Priority Number |
| **SIPOC** | Suppliers, Inputs, Process, Outputs, Customers |
| **SRS** | Software Requirements Specification |
| **TQM** | Total Quality Management |
| **VOC** | Voice of the Customer |
