## Costing audit — pack `icecream` — PASS

- Run: 2026-12-16T07:50:28+00:00 · tolerance 1.0 % · MES: in-process localhost/icb_test
- Golden: 2026-10-19T12:50:08+00:00 · workbook month 2026-09 · GRP sha256 `ed4d57bcd6d5` · 48 scenarios
- Cells: UNVERIFIABLE 40, ACCEPTED 65, PASS 391, SKIP 116
- Full report: `costing_audit_icecream.html` (CI artifact)
- ⚠ accepted list: accepted_differences.prod.yaml (--env prod)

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

### Tolerated differences (65 cells)

- icecream 4.9 up · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (15)
- icecream up to 3,2 · DRD · [BURT SLIP] Burt's rear-door TAPPING row prices the buffer plate, not the tapping blocks: 'icecream up to 3,2'!E41 and 'icecream up to 4.8'!E45 = '[2]SRD FLOOR PLATE'!$F$24*3 instead of TAPING BLOCKS (+R259.72 per door section on Burt's side). MES is right. Clears with Burt's fix list B-01, B-02. — review by 2027-02-28 (8)
- icecream up to 3,2 · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (10)
- icecream up to 3,2 · SRD · [BURT SLIP] Burt's rear-door TAPPING row prices the buffer plate, not the tapping blocks: 'icecream up to 3,2'!E41 and 'icecream up to 4.8'!E45 = '[2]SRD FLOOR PLATE'!$F$24*3 instead of TAPING BLOCKS (+R259.72 per door section on Burt's side). MES is right. Clears with Burt's fix list B-01, B-02. — review by 2027-02-28 (2)
- icecream up to 4.8 · DRD · [BURT SLIP] Burt's rear-door TAPPING row prices the buffer plate, not the tapping blocks: 'icecream up to 3,2'!E41 and 'icecream up to 4.8'!E45 = '[2]SRD FLOOR PLATE'!$F$24*3 instead of TAPING BLOCKS (+R259.72 per door section on Burt's side). MES is right. Clears with Burt's fix list B-01, B-02. — review by 2027-02-28 (3)
- icecream up to 4.8 · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (15)
- icecream up to 4.8 · SRD · [BURT SLIP] Burt's rear-door TAPPING row prices the buffer plate, not the tapping blocks: 'icecream up to 3,2'!E41 and 'icecream up to 4.8'!E45 = '[2]SRD FLOOR PLATE'!$F$24*3 instead of TAPING BLOCKS (+R259.72 per door section on Burt's side). MES is right. Clears with Burt's fix list B-01, B-02. — review by 2027-02-28 (12)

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
