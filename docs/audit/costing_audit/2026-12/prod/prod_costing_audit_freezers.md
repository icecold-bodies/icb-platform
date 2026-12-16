## Costing audit — pack `freezers` — PASS

- Run: 2026-12-16T07:49:05+00:00 · tolerance 1.0 % · MES: in-process localhost/icb_test
- Golden: 2026-10-19T12:48:09+00:00 · workbook month 2026-09 · GRP sha256 `ed4d57bcd6d5` · 54 scenarios
- Cells: ACCEPTED 98, PASS 475, SKIP 117
- Full report: `costing_audit_freezers.html` (CI artifact)
- ⚠ accepted list: accepted_differences.prod.yaml (--env prod)

### Known defects — accepted, tracked, awaiting a work order (24 cells)

- UP TO 4.8 MT FREEZER  (2 · SUB FRAME + LIGHT BOX ASSY · [BURT] SMALL MOUNTING BRACKET on FREEZER MEDIUM: Burt's sheet prices BIG and SMALL at R68.80 (G178 / G179); the MES prices the small bracket on its own (-R125.68). Burt to decide (fix list B-08). — review by 2027-02-28 (24)

### Tolerated differences (74 cells)

- 4.9 & UP FREEZER BODY (2 · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (18)
- UP TO 2,3 MTR FREEZER · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (12)
- UP TO 4.8 MT FREEZER  (2 · DRD DOOR FITTINGS · [MES AHEAD] FREEZER MEDIUM DRD DOOR FITTINGS: Michael changed prod on purpose - CSLB HINGES 6 -> 4 on the double rear door (bom 2447; -R293.46 = 2 x R146.73); Burt's sheet has not caught up (keep in step: E-03). — review by 2027-02-28 (20)
- UP TO 4.8 MT FREEZER  (2 · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (24)

### Oracle findings and probe notes

- UP TO 2,3 MTR FREEZER: MES master '1ST ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (12)
- UP TO 2,3 MTR FREEZER: MES master '2ND ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (12)
- UP TO 2,3 MTR FREEZER: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (12)
- UP TO 2,3 MTR FREEZER: MES master 'RICE GRAIN ALU FLOOR' has no flag on the sheet — left at body default OFF (12)
