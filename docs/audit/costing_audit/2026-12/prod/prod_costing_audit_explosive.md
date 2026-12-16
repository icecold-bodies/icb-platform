## Costing audit — pack `explosive` — PASS

- Run: 2026-12-16T07:51:55+00:00 · tolerance 1.0 % · MES: in-process localhost/icb_test
- Golden: 2026-10-19T12:52:19+00:00 · workbook month 2026-09 · GRP sha256 `ed4d57bcd6d5` · 54 scenarios
- Cells: UNVERIFIABLE 36, ACCEPTED 75, PASS 456, SKIP 117
- Full report: `costing_audit_explosive.html` (CI artifact)
- ⚠ accepted list: accepted_differences.prod.yaml (--env prod)

### Unverifiable (36 cells)

- EXPLOSIVE 2.7 TO 4.8 · DRD · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE 2.7 TO 4.8 · FRONT · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE 2.7 TO 4.8 · ROOF · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE 2.7 TO 4.8 · SIDES · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE 4.9 AND UP · DRD · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE 4.9 AND UP · FRONT · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE 4.9 AND UP · ROOF · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE 4.9 AND UP · SIDES · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE UP TO 2.7 · DRD · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE UP TO 2.7 · FRONT · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE UP TO 2.7 · ROOF · EXCEL_NO_PRICE:EPS (3 scenarios)
- EXPLOSIVE UP TO 2.7 · SIDES · EXCEL_NO_PRICE:EPS (3 scenarios)

### Known defects — accepted, tracked, awaiting a work order (3 cells)

- EXPLOSIVE UP TO 2.7 · SRD · [BURT] 0.9 MM ALU PLATE on the EXPLOSIVE UP TO 2.7 single rear door: Burt's sheet prices 2 full sheets (F44 = F31; H44 = G44 x F44); the MES prices the plate it cuts (-R336.68). Burt to decide (fix list B-10). — review by 2027-02-28 (3)

### Tolerated differences (72 cells)

- EXPLOSIVE 2.7 TO 4.8 · DRD · [FINN CHANGEOVER] The two bigger explosive bodies' rear double doors are on 4MM PF PLYWOOD R68.79 per m2 (RT15_RULING_2 Q3, Burt: yes), the board the up-to-2.7 body's doors already use; Burt's sheets still price them at R86.58. — review by 2027-02-28 (12)
- EXPLOSIVE 2.7 TO 4.8 · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (18)
- EXPLOSIVE 4.9 AND UP · DRD · [FINN CHANGEOVER] The two bigger explosive bodies' rear double doors are on 4MM PF PLYWOOD R68.79 per m2 (RT15_RULING_2 Q3, Burt: yes), the board the up-to-2.7 body's doors already use; Burt's sheets still price them at R86.58. — review by 2027-02-28 (12)
- EXPLOSIVE 4.9 AND UP · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (18)
- EXPLOSIVE UP TO 2.7 · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (12)

### Oracle findings and probe notes

- EXPLOSIVE 4.9 AND UP: MES master '1ST ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (18)
- EXPLOSIVE 4.9 AND UP: MES master '2ND ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (18)
- EXPLOSIVE 4.9 AND UP: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (18)
- EXPLOSIVE 4.9 AND UP: MES master 'RICE GRAIN ALU FLOOR' has no flag on the sheet — left at body default ON (18)
- EXPLOSIVE 4.9 AND UP: mixed PU references on the sheet as saved: 1x 32D (C17) + 4x 4G (C19); normalised to 4G for this scenario (18)
- EXPLOSIVE UP TO 2.7: MES master '1ST ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (18)
- EXPLOSIVE UP TO 2.7: MES master '2ND ROW ALU KICK PLATE' has no flag on the sheet — left at body default OFF (18)
- EXPLOSIVE UP TO 2.7: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (18)
- EXPLOSIVE UP TO 2.7: MES master 'RICE GRAIN ALU FLOOR' has no flag on the sheet — left at body default ON (18)
