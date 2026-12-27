# Pareto analysis

[Documentation](../README.md) / Quality management

The 80/20 rule says that a few causes bring most of the trouble. The 34 defects of the [defect log](defect-log.md) were grouped by their root cause and counted in two ways: how often a cause appeared, and how much harm it could do.

## Weighted by severity

A critical defect counts 9 points, a major one 3 and a minor one 1.

![Pareto chart by impact](../assets/diagrams/pareto-impact.svg)

| Root cause | Points | Share | Sum |
| --- | ---: | ---: | ---: |
| **Timing and simultaneous actions** | 58 | 36 % | 36 % |
| **Calculation and record rules** | 54 | 33 % | 69 % |
| **Outside services** | 18 | 11 % | 80 % |
| **Job isolation** | 15 | 9 % | 90 % |
| **Performance** | 6 | 4 % | 93 % |
| **Display** | 6 | 4 % | 97 % |
| **Input validation** | 5 | 3 % | 100 % |

**Three of seven causes carry 80 % of the impact.** Each of them was answered with a rule for the whole system, not only with single corrections:

| Vital cause | What was done for the whole system |
| --- | --- |
| **Timing and simultaneous actions** | Limits are checked again at the moment that counts; rows are locked; actions on one till or box run one after the other |
| **Calculation and record rules** | Credit notes add up to exactly the bill; months add up to the report; long lists are never cut |
| **Outside services** | The provider is asked again for a day; a server that is down costs no tries; staff see every problem |

## Counted by frequency

![Pareto chart by frequency](../assets/diagrams/pareto-frequency.svg)

| Root cause | Defects | Share | Sum |
| --- | ---: | ---: | ---: |
| **Calculation and record rules** | 8 | 24 % | 24 % |
| **Timing and simultaneous actions** | 8 | 24 % | 47 % |
| **Job isolation** | 5 | 15 % | 62 % |
| **Outside services** | 4 | 12 % | 74 % |
| **Performance** | 4 | 12 % | 85 % |
| **Input validation** | 3 | 9 % | 94 % |
| **Display** | 2 | 6 % | 100 % |

Both charts point to the same two causes at the top. The weighting shows why it pays to look at severity as well: outside services move up to third place.

## Result

All 34 defects are corrected, and each one left a test behind. The deeper causes are in the [fishbone diagrams](fishbone.md).
