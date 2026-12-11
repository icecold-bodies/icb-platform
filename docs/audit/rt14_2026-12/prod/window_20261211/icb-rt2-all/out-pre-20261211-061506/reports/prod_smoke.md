## Costing audit — pack `smoke` — FAIL

- Run: 2026-12-11T04:15:08+00:00 · tolerance 1.0 % · MES: in-process 127.0.0.1/icb_platform
- Golden: 2026-10-19T12:43:28+00:00 · workbook month 2026-09 · GRP sha256 `ed4d57bcd6d5` · 18 scenarios
- Cells: FLAG 3, EXPIRED 27, PASS 159, SKIP 45
- Full report: `prod_smoke.html` (CI artifact)
- ⚠ accepted list: accepted_differences.prod.yaml (--env prod)

### Unaccepted differences (30)

| body | section | scenario | Excel | MES | var % | status | likely cause |
|---|---|---|---:|---:|---:|---|---|
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.2 W2.5 H2.4 as_sheet | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L5.6 W2.5 H2.4 as_sheet | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L6 W2.5 H2.4 as_sheet | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.2 W2.5 H2.4 roof_floor_eps | 5,920.60 | 5,627.14 | 4.96 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L5.6 W2.5 H2.4 roof_floor_eps | 5,920.60 | 5,627.14 | 4.96 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L6 W2.5 H2.4 roof_floor_eps | 5,920.60 | 5,627.14 | 4.96 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.2 W2.5 H2.4 as_sheet | 34,797.93 | 35,281.64 | 1.39 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+483.73) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L5.6 W2.5 H2.4 as_sheet | 45,781.52 | 46,424.57 | 1.41 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+643.08) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L6 W2.5 H2.4 as_sheet | 48,919.69 | 49,608.26 | 1.41 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+688.62) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.2 W2.5 H2.4 roof_floor_eps | 33,266.83 | 33,750.54 | 1.45 | FLAG ACCEPTED_AMOUNT_CHANGED entry 4 pinned +1019.51; actual +483.71 | PRICE_DIFF 12MM PF PLYWOOD (+483.73) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L5.6 W2.5 H2.4 roof_floor_eps | 43,746.05 | 44,389.10 | 1.47 | FLAG ACCEPTED_AMOUNT_CHANGED entry 4 pinned +1355.36; actual +643.05 | PRICE_DIFF 12MM PF PLYWOOD (+643.08) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L6 W2.5 H2.4 roof_floor_eps | 46,740.12 | 47,428.69 | 1.47 | FLAG ACCEPTED_AMOUNT_CHANGED entry 4 pinned +1451.31; actual +688.57 | PRICE_DIFF 12MM PF PLYWOOD (+688.62) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.2 W2.5 H2.4 as_sheet | 8,324.85 | 8,199.17 | 1.51 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L5.6 W2.5 H2.4 as_sheet | 9,005.25 | 8,879.57 | 1.40 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L6 W2.5 H2.4 as_sheet | 9,199.65 | 9,073.97 | 1.37 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.2 W2.5 H2.4 roof_floor_eps | 8,324.85 | 8,199.17 | 1.51 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L5.6 W2.5 H2.4 roof_floor_eps | 9,005.25 | 8,879.57 | 1.40 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L6 W2.5 H2.4 roof_floor_eps | 9,199.65 | 9,073.97 | 1.37 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| icecream up to 4.8 | FLOOR | L3.6 W2.3 H2.26 as_sheet | 14,967.61 | 13,053.50 | 12.79 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-1914.11) |
| icecream up to 4.8 | FLOOR | L4.2 W2.3 H2.26 as_sheet | 17,398.73 | 15,169.97 | 12.81 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2228.75) |
| icecream up to 4.8 | FLOOR | L4.8 W2.3 H2.26 as_sheet | 19,829.85 | 17,286.45 | 12.83 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2543.40) |
| icecream up to 4.8 | FLOOR | L3.6 W2.3 H2.26 srd | 14,967.61 | 13,053.50 | 12.79 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-1914.11) |
| icecream up to 4.8 | FLOOR | L4.2 W2.3 H2.26 srd | 17,398.73 | 15,169.97 | 12.81 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2228.75) |
| icecream up to 4.8 | FLOOR | L4.8 W2.3 H2.26 srd | 19,829.85 | 17,286.45 | 12.83 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2543.40) |
| icecream up to 4.8 | SRD | L3.6 W2.3 H2.26 as_sheet | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.2 W2.3 H2.26 as_sheet | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.8 W2.3 H2.26 as_sheet | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L3.6 W2.3 H2.26 srd | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.2 W2.3 H2.26 srd | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.8 W2.3 H2.26 srd | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |

### Oracle findings and probe notes

- UP TO 5.5 CHILLER AND 2.3 WIDE: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (6)
- icecream up to 4.8: MES master '1ST ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (6)
- icecream up to 4.8: MES master '2ND ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (6)
- icecream up to 4.8: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (6)
- icecream up to 4.8: MES master 'RICE GRAIN ALU FLOOR' has no flag on the sheet — left at body default OFF (6)
