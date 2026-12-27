# RestroFlow documentation

![RestroFlow](assets/diagrams/banner.svg)

Everything about the project, from the first requirement to the daily work in the restaurant.

## Project

| Document | What is in it |
| --- | --- |
| [Project report](project/project-report.md) | The whole project in one document: problem, method, results, conclusion |
| [Project scope](project/scope.md) | Purpose, objectives, functions, course reviews |
| [Software Requirements Specification](project/srs.md) | Use cases, 51 functional and 10 non-functional requirements, each with its test |

## Design

| Document | What is in it |
| --- | --- |
| [System architecture](design/system-architecture.md) | Modules, technology, deployment, security |
| [Process flowcharts](design/process-flowcharts.md) | Twelve processes from the order to the backup |
| [Data flow diagrams](design/data-flow.md) | Context, main processes and billing in detail |
| [Database design](design/database-design.md) | ER diagrams, all 126 tables, protected records |
| [User interface and Q03](design/user-interface.md) | Dark mode, themes, dashboard, search, calendar |
| [Roles and permissions](design/roles-and-permissions.md) | Six roles, 39 permissions, menu of each role |
| [Business rules](design/business-rules.md) | 108 rules behind orders, bills, stock and staff |

## Quality management

| Document | What is in it |
| --- | --- |
| [Voice of the Customer](tqm/voice-of-customer.md) | 18 stakeholders, 54 statements, House of Quality |
| [SIPOC](tqm/sipoc.md) | The core process on one page |
| [CTQ tree](tqm/ctq.md) | Measurable requirements and results |
| [FMEA](tqm/fmea.md) | 54 risks before and after the controls |
| [Defect log and checksheets](tqm/defect-log.md) | 34 defects, all corrected, with their tests |
| [Pareto analysis](tqm/pareto.md) | The few causes with the most impact |
| [Fishbone diagrams](tqm/fishbone.md) | Causes of billing errors and lost time, five whys |
| [PDCA log and Poka-Yoke](tqm/pdca.md) | Rounds of improvement, mistakes made impossible |

## Testing

| Document | What is in it |
| --- | --- |
| [Test report](testing/test-report.md) | 871 server tests, 18 walkthroughs, speed, contrast, security |

## Guides

| Document | What is in it |
| --- | --- |
| [Installation](guides/installation.md) | From an empty computer to the first order |
| [User manual](guides/user-manual.md) | Daily work of each role, with pictures |
| [Operations](guides/operations.md) | Backups, printers, kiosk, buzzers, phones, offline work |
| [Demo guide](guides/demo-guide.md) | The example restaurant and a ten-minute demonstration |
| [Integrations](guides/integrations.md) | Keys, webhooks, delivery apps, MCP |

## Credits

[Credits and licences](credits.md) names the software, typefaces and photos made by others.

The charts are drawn by [`assets/source/charts.py`](assets/source/charts.py) from the data in [`assets/source/data`](assets/source/data).
