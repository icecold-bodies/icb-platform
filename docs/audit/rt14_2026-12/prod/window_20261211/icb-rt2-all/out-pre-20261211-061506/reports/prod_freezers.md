## Costing audit — pack `freezers` — FAIL

- Run: 2026-12-11T04:15:15+00:00 · tolerance 1.0 % · MES: in-process 127.0.0.1/icb_platform
- Golden: 2026-10-19T12:48:09+00:00 · workbook month 2026-09 · GRP sha256 `ed4d57bcd6d5` · 54 scenarios
- Cells: FLAG 16, EXPIRED 64, PASS 493, SKIP 117
- Full report: `prod_freezers.html` (CI artifact)
- ⚠ accepted list: accepted_differences.prod.yaml (--env prod)

### Unaccepted differences (80)

| body | section | scenario | Excel | MES | var % | status | likely cause |
|---|---|---|---:|---:|---:|---|---|
| UP TO 2,3 MTR FREEZER | FLOOR | L1.8 W1.68 H1.39 all_pu | 5,758.93 | 6,112.26 | 6.13 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+714.19) |
| UP TO 2,3 MTR FREEZER | FLOOR | L2.31 W1.68 H1.39 all_pu | 7,070.43 | 7,521.16 | 6.38 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+911.08) |
| UP TO 2,3 MTR FREEZER | FLOOR | L1.8 W1.68 H1.39 as_sheet | 4,854.95 | 5,208.28 | 7.28 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+714.19) |
| UP TO 2,3 MTR FREEZER | FLOOR | L2.31 W1.68 H1.39 as_sheet | 5,917.24 | 6,367.97 | 7.62 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+911.08) |
| UP TO 2,3 MTR FREEZER | FLOOR | L1.8 W1.68 H1.39 drd | 4,854.95 | 5,208.28 | 7.28 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+714.19) |
| UP TO 2,3 MTR FREEZER | FLOOR | L2.31 W1.68 H1.39 drd | 5,917.24 | 6,367.97 | 7.62 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+911.08) |
| UP TO 2,3 MTR FREEZER | FLOOR | L1.8 W1.68 H1.39 foam_4g | 4,854.95 | 5,208.28 | 7.28 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+714.19) |
| UP TO 2,3 MTR FREEZER | FLOOR | L2.31 W1.68 H1.39 foam_4g | 5,917.24 | 6,367.97 | 7.62 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+911.08) |
| UP TO 2,3 MTR FREEZER | FLOOR | L1.8 W1.68 H1.39 roof_floor_eps | 4,854.95 | 5,208.28 | 7.28 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+714.19) |
| UP TO 2,3 MTR FREEZER | FLOOR | L2.31 W1.68 H1.39 roof_floor_eps | 5,917.24 | 6,367.97 | 7.62 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+911.08) |
| UP TO 2,3 MTR FREEZER | FLOOR | L1.8 W1.68 H1.39 srd | 4,854.95 | 5,208.28 | 7.28 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+714.19) |
| UP TO 2,3 MTR FREEZER | FLOOR | L2.31 W1.68 H1.39 srd | 5,917.24 | 6,367.97 | 7.62 | FLAG | EXTRA_IN_MES 9 MM FINN PLYWOOD (+911.08) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L3 W2.5 H2.4 all_pu | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.2 W2.5 H2.4 all_pu | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.8 W2.5 H2.4 all_pu | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L5.6 W2.5 H2.4 all_pu | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L3 W2.5 H2.4 as_sheet | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.2 W2.5 H2.4 as_sheet | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.8 W2.5 H2.4 as_sheet | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L5.6 W2.5 H2.4 as_sheet | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L3 W2.5 H2.4 drd | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.2 W2.5 H2.4 drd | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.8 W2.5 H2.4 drd | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L5.6 W2.5 H2.4 drd | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L3 W2.5 H2.4 foam_4g | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.2 W2.5 H2.4 foam_4g | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.8 W2.5 H2.4 foam_4g | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L5.6 W2.5 H2.4 foam_4g | 5,983.99 | 5,690.53 | 4.90 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L3 W2.5 H2.4 roof_floor_eps | 5,920.60 | 5,627.14 | 4.96 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.2 W2.5 H2.4 roof_floor_eps | 5,920.60 | 5,627.14 | 4.96 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L4.8 W2.5 H2.4 roof_floor_eps | 5,920.60 | 5,627.14 | 4.96 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | DRD DOOR FITTINGS | L5.6 W2.5 H2.4 roof_floor_eps | 5,920.60 | 5,627.14 | 4.96 | EXPIRED accepted entry 6 review_by 2026-11-30 has passed | QTY_DIFF CSLB HINGES (-293.46) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L3 W2.5 H2.4 all_pu | 25,383.43 | 25,730.56 | 1.37 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+347.16) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.2 W2.5 H2.4 all_pu | 34,797.93 | 35,281.64 | 1.39 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+483.73) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.8 W2.5 H2.4 all_pu | 39,505.18 | 40,057.18 | 1.40 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+552.03) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L5.6 W2.5 H2.4 all_pu | 45,781.52 | 46,424.57 | 1.41 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+643.08) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L3 W2.5 H2.4 as_sheet | 25,383.43 | 25,730.56 | 1.37 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+347.16) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.2 W2.5 H2.4 as_sheet | 34,797.93 | 35,281.64 | 1.39 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+483.73) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.8 W2.5 H2.4 as_sheet | 39,505.18 | 40,057.18 | 1.40 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+552.03) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L5.6 W2.5 H2.4 as_sheet | 45,781.52 | 46,424.57 | 1.41 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+643.08) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L3 W2.5 H2.4 drd | 25,383.43 | 25,730.56 | 1.37 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+347.16) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.2 W2.5 H2.4 drd | 34,797.93 | 35,281.64 | 1.39 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+483.73) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.8 W2.5 H2.4 drd | 39,505.18 | 40,057.18 | 1.40 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+552.03) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L5.6 W2.5 H2.4 drd | 45,781.52 | 46,424.57 | 1.41 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+643.08) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L3 W2.5 H2.4 foam_4g | 26,117.91 | 26,465.04 | 1.33 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+347.16) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.2 W2.5 H2.4 foam_4g | 35,821.39 | 36,305.10 | 1.35 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+483.73) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.8 W2.5 H2.4 foam_4g | 40,673.13 | 41,225.13 | 1.36 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+552.03) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L5.6 W2.5 H2.4 foam_4g | 47,142.11 | 47,785.16 | 1.36 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+643.08) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L3 W2.5 H2.4 roof_floor_eps | 24,284.64 | 24,631.77 | 1.43 | FLAG ACCEPTED_AMOUNT_CHANGED entry 4 pinned +731.65; actual +347.13 | PRICE_DIFF 12MM PF PLYWOOD (+347.16) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.2 W2.5 H2.4 roof_floor_eps | 33,266.83 | 33,750.54 | 1.45 | FLAG ACCEPTED_AMOUNT_CHANGED entry 4 pinned +1019.51; actual +483.71 | PRICE_DIFF 12MM PF PLYWOOD (+483.73) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.8 W2.5 H2.4 roof_floor_eps | 37,757.93 | 38,309.92 | 1.46 | FLAG ACCEPTED_AMOUNT_CHANGED entry 4 pinned +1163.44; actual +551.99 | PRICE_DIFF 12MM PF PLYWOOD (+552.03) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L5.6 W2.5 H2.4 roof_floor_eps | 43,746.05 | 44,389.10 | 1.47 | FLAG ACCEPTED_AMOUNT_CHANGED entry 4 pinned +1355.36; actual +643.05 | PRICE_DIFF 12MM PF PLYWOOD (+643.08) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L3 W2.5 H2.4 srd | 25,383.43 | 25,730.56 | 1.37 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+347.16) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.2 W2.5 H2.4 srd | 34,797.93 | 35,281.64 | 1.39 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+483.73) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L4.8 W2.5 H2.4 srd | 39,505.18 | 40,057.18 | 1.40 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+552.03) |
| UP TO 4.8 MT FREEZER  (2 | FLOOR | L5.6 W2.5 H2.4 srd | 45,781.52 | 46,424.57 | 1.41 | EXPIRED accepted entry 4 review_by 2026-11-30 has passed | PRICE_DIFF 12MM PF PLYWOOD (+643.08) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L3 W2.5 H2.4 all_pu | 7,741.65 | 7,615.97 | 1.62 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.2 W2.5 H2.4 all_pu | 8,324.85 | 8,199.17 | 1.51 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.8 W2.5 H2.4 all_pu | 8,616.45 | 8,490.77 | 1.46 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L5.6 W2.5 H2.4 all_pu | 9,005.25 | 8,879.57 | 1.40 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L3 W2.5 H2.4 as_sheet | 7,741.65 | 7,615.97 | 1.62 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.2 W2.5 H2.4 as_sheet | 8,324.85 | 8,199.17 | 1.51 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.8 W2.5 H2.4 as_sheet | 8,616.45 | 8,490.77 | 1.46 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L5.6 W2.5 H2.4 as_sheet | 9,005.25 | 8,879.57 | 1.40 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L3 W2.5 H2.4 drd | 7,741.65 | 7,615.97 | 1.62 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.2 W2.5 H2.4 drd | 8,324.85 | 8,199.17 | 1.51 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.8 W2.5 H2.4 drd | 8,616.45 | 8,490.77 | 1.46 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L5.6 W2.5 H2.4 drd | 9,005.25 | 8,879.57 | 1.40 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L3 W2.5 H2.4 foam_4g | 7,741.65 | 7,615.97 | 1.62 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.2 W2.5 H2.4 foam_4g | 8,324.85 | 8,199.17 | 1.51 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.8 W2.5 H2.4 foam_4g | 8,616.45 | 8,490.77 | 1.46 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L5.6 W2.5 H2.4 foam_4g | 9,005.25 | 8,879.57 | 1.40 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L3 W2.5 H2.4 roof_floor_eps | 7,741.65 | 7,615.97 | 1.62 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.2 W2.5 H2.4 roof_floor_eps | 8,324.85 | 8,199.17 | 1.51 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.8 W2.5 H2.4 roof_floor_eps | 8,616.45 | 8,490.77 | 1.46 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L5.6 W2.5 H2.4 roof_floor_eps | 9,005.25 | 8,879.57 | 1.40 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L3 W2.5 H2.4 srd | 7,741.65 | 7,615.97 | 1.62 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.2 W2.5 H2.4 srd | 8,324.85 | 8,199.17 | 1.51 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L4.8 W2.5 H2.4 srd | 8,616.45 | 8,490.77 | 1.46 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |
| UP TO 4.8 MT FREEZER  (2 | SUB FRAME + LIGHT BOX ASSY | L5.6 W2.5 H2.4 srd | 9,005.25 | 8,879.57 | 1.40 | EXPIRED accepted entry 2 review_by 2026-11-30 has passed | PRICE_DIFF SMALL MOUNTING BRACKET (-125.68) |

### Oracle findings and probe notes

- UP TO 2,3 MTR FREEZER: MES master '1ST ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (12)
- UP TO 2,3 MTR FREEZER: MES master '2ND ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (12)
- UP TO 2,3 MTR FREEZER: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (12)
- UP TO 2,3 MTR FREEZER: MES master 'RICE GRAIN ALU FLOOR' has no flag on the sheet — left at body default OFF (12)
