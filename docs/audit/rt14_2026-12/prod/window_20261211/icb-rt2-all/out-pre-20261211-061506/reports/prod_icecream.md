## Costing audit — pack `icecream` — FAIL

- Run: 2026-12-11T04:15:18+00:00 · tolerance 1.0 % · MES: in-process 127.0.0.1/icb_platform
- Golden: 2026-10-19T12:50:08+00:00 · workbook month 2026-09 · GRP sha256 `ed4d57bcd6d5` · 48 scenarios
- Cells: EXPIRED 40, UNVERIFIABLE 40, PASS 416, SKIP 116
- Full report: `prod_icecream.html` (CI artifact)
- ⚠ accepted list: accepted_differences.prod.yaml (--env prod)

### Unaccepted differences (40)

| body | section | scenario | Excel | MES | var % | status | likely cause |
|---|---|---|---:|---:|---:|---|---|
| icecream up to 3,2 | DRD | L2.4 W2.1 H2 all_pu | 5,448.99 | 5,189.24 | 4.77 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 3,2 | DRD | L3.2 W2.1 H2 all_pu | 5,448.99 | 5,189.24 | 4.77 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 3,2 | DRD | L2.4 W2.1 H2 as_sheet | 5,448.99 | 5,189.24 | 4.77 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 3,2 | DRD | L3.2 W2.1 H2 as_sheet | 5,448.99 | 5,189.24 | 4.77 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 3,2 | DRD | L2.4 W2.1 H2 drd | 5,448.99 | 5,189.24 | 4.77 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 3,2 | DRD | L3.2 W2.1 H2 drd | 5,448.99 | 5,189.24 | 4.77 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 3,2 | DRD | L2.4 W2.1 H2 foam_4g | 6,222.13 | 5,962.38 | 4.17 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 3,2 | DRD | L3.2 W2.1 H2 foam_4g | 6,222.13 | 5,962.38 | 4.17 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 3,2 | SRD | L2.4 W2.1 H2 srd | 4,377.51 | 4,117.76 | 5.93 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 3,2 | SRD | L3.2 W2.1 H2 srd | 4,377.51 | 4,117.76 | 5.93 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | DRD | L3.6 W2.3 H2.26 drd | 5,021.09 | 4,761.32 | 5.17 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 1 MES line(s) (-493.72) |
| icecream up to 4.8 | DRD | L4.2 W2.3 H2.26 drd | 5,021.09 | 4,761.32 | 5.17 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 1 MES line(s) (-493.72) |
| icecream up to 4.8 | DRD | L4.8 W2.3 H2.26 drd | 5,021.09 | 4,761.32 | 5.17 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 1 MES line(s) (-493.72) |
| icecream up to 4.8 | FLOOR | L3.6 W2.3 H2.26 all_pu | 14,967.61 | 13,053.50 | 12.79 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-1914.11) |
| icecream up to 4.8 | FLOOR | L4.2 W2.3 H2.26 all_pu | 17,398.73 | 15,169.97 | 12.81 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2228.75) |
| icecream up to 4.8 | FLOOR | L4.8 W2.3 H2.26 all_pu | 19,829.85 | 17,286.45 | 12.83 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2543.40) |
| icecream up to 4.8 | FLOOR | L3.6 W2.3 H2.26 as_sheet | 14,967.61 | 13,053.50 | 12.79 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-1914.11) |
| icecream up to 4.8 | FLOOR | L4.2 W2.3 H2.26 as_sheet | 17,398.73 | 15,169.97 | 12.81 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2228.75) |
| icecream up to 4.8 | FLOOR | L4.8 W2.3 H2.26 as_sheet | 19,829.85 | 17,286.45 | 12.83 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2543.40) |
| icecream up to 4.8 | FLOOR | L3.6 W2.3 H2.26 drd | 14,967.61 | 13,053.50 | 12.79 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-1914.11) |
| icecream up to 4.8 | FLOOR | L4.2 W2.3 H2.26 drd | 17,398.73 | 15,169.97 | 12.81 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2228.75) |
| icecream up to 4.8 | FLOOR | L4.8 W2.3 H2.26 drd | 19,829.85 | 17,286.45 | 12.83 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2543.40) |
| icecream up to 4.8 | FLOOR | L3.6 W2.3 H2.26 foam_4g | 16,644.59 | 14,730.48 | 11.50 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-1914.11) |
| icecream up to 4.8 | FLOOR | L4.2 W2.3 H2.26 foam_4g | 19,351.38 | 17,122.62 | 11.52 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2228.75) |
| icecream up to 4.8 | FLOOR | L4.8 W2.3 H2.26 foam_4g | 22,058.17 | 19,514.76 | 11.53 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2543.40) |
| icecream up to 4.8 | FLOOR | L3.6 W2.3 H2.26 srd | 14,967.61 | 13,053.50 | 12.79 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-1914.11) |
| icecream up to 4.8 | FLOOR | L4.2 W2.3 H2.26 srd | 17,398.73 | 15,169.97 | 12.81 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2228.75) |
| icecream up to 4.8 | FLOOR | L4.8 W2.3 H2.26 srd | 19,829.85 | 17,286.45 | 12.83 | EXPIRED accepted entry 0 review_by 2026-11-30 has passed | MISSING_IN_MES 12MM PF PLYWOOD (-2543.40) |
| icecream up to 4.8 | SRD | L3.6 W2.3 H2.26 all_pu | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.2 W2.3 H2.26 all_pu | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.8 W2.3 H2.26 all_pu | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L3.6 W2.3 H2.26 as_sheet | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.2 W2.3 H2.26 as_sheet | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.8 W2.3 H2.26 as_sheet | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L3.6 W2.3 H2.26 foam_4g | 7,276.35 | 7,016.58 | 3.57 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.2 W2.3 H2.26 foam_4g | 7,276.35 | 7,016.58 | 3.57 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.8 W2.3 H2.26 foam_4g | 7,276.35 | 7,016.58 | 3.57 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L3.6 W2.3 H2.26 srd | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.2 W2.3 H2.26 srd | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |
| icecream up to 4.8 | SRD | L4.8 W2.3 H2.26 srd | 6,348.59 | 6,088.82 | 4.09 | EXPIRED accepted entry 1 review_by 2026-11-30 has passed | GROUP_DIFF 130*62MM TAPPING BLOCKS ~ 2 MES line(s) (-259.72) |

### Unverifiable (40 cells)

- icecream 4.9 up · DRD · EXCEL_NO_PRICE:EPS (3 scenarios)
- icecream 4.9 up · FLOOR · EXCEL_NO_PRICE:EPS (3 scenarios)
- icecream 4.9 up · FRONT · EXCEL_NO_PRICE:EPS (3 scenarios)
- icecream 4.9 up · ROOF · EXCEL_NO_PRICE:EPS (3 scenarios)
- icecream 4.9 up · SIDES · EXCEL_NO_PRICE:EPS (3 scenarios)
- icecream up to 3,2 · DRD · EXCEL_NO_PRICE:EPS (2 scenarios)
- icecream up to 3,2 · FLOOR · EXCEL_NO_PRICE:EPS (2 scenarios)
- icecream up to 3,2 · FRONT · EXCEL_NO_PRICE:EPS (2 scenarios)
- icecream up to 3,2 · ROOF · EXCEL_NO_PRICE:EPS (2 scenarios)
- icecream up to 3,2 · SIDES · EXCEL_NO_PRICE:EPS (2 scenarios)
- icecream up to 4.8 · FLOOR · EXCEL_NO_PRICE:EPS (3 scenarios)
- icecream up to 4.8 · FRONT · EXCEL_NO_PRICE:EPS (3 scenarios)
- icecream up to 4.8 · ROOF · EXCEL_NO_PRICE:EPS (3 scenarios)
- icecream up to 4.8 · SIDES · EXCEL_NO_PRICE:EPS (3 scenarios)
- icecream up to 4.8 · SRD · EXCEL_NO_PRICE:EPS (3 scenarios)

### Oracle findings and probe notes

- icecream 4.9 up: MES master '1ST ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (18)
- icecream 4.9 up: MES master '2ND ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (18)
- icecream 4.9 up: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default ON (18)
- icecream 4.9 up: MES master 'RICE GRAIN ALU FLOOR' has no flag on the sheet — left at body default OFF (18)
- icecream up to 3,2: MES master '1ST ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (12)
- icecream up to 3,2: MES master '2ND ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (12)
- icecream up to 3,2: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (12)
- icecream up to 3,2: MES master 'RICE GRAIN ALU FLOOR' has no flag on the sheet — left at body default OFF (12)
- icecream up to 4.8: MES master '1ST ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (18)
- icecream up to 4.8: MES master '2ND ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (18)
- icecream up to 4.8: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (18)
- icecream up to 4.8: MES master 'RICE GRAIN ALU FLOOR' has no flag on the sheet — left at body default OFF (18)
