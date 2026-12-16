## Costing audit — pack `chillers` — PASS

- Run: 2026-12-16T07:47:41+00:00 · tolerance 1.0 % · MES: in-process localhost/icb_test
- Golden: 2026-10-19T12:45:48+00:00 · workbook month 2026-09 · GRP sha256 `ed4d57bcd6d5` · 56 scenarios
- Cells: ACCEPTED 56, PASS 534, SKIP 126
- Full report: `costing_audit_chillers.html` (CI artifact)
- ⚠ accepted list: accepted_differences.prod.yaml (--env prod)

### Tolerated differences (56 cells)

- 4.9 & UP CHILLER AND 2.5 WIDE · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (32)
- UP TO 2.3 CHILLER BODY · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (12)
- UP TO 5.5 CHILLER AND 2.3 WIDE · FLOOR · [FINN CHANGEOVER] MES floors are on the FINN / Birch boards Burt signed (RT15_RULING_2): 9 mm R296.29, 12 mm R306.17, 18 mm R402.61, 21 mm R487.10 per m2, applied on prod 16 Dec 2026. Burt's sheets still price the PF floor boards. The 2.3 m floors (already on 9 mm FINN since 12 Nov) are folded in here. — review by 2027-02-28 (12)

### Oracle findings and probe notes

- 4.9 & UP CHILLER AND 2.5 WIDE: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (32)
- UP TO 2.3 CHILLER BODY: MES master '1ST ROW KICKPLATE' has no flag on the sheet — left at body default OFF (12)
- UP TO 2.3 CHILLER BODY: MES master '2ND ROW KICKPLATE' has no flag on the sheet — left at body default OFF (12)
- UP TO 2.3 CHILLER BODY: MES master 'RICE GRAIN FLOOR' has no flag on the sheet — left at body default OFF (12)
- UP TO 5.5 CHILLER AND 2.3 WIDE: MES master 'ALU EXTRUTION FLOOR' has no flag on the sheet — left at body default OFF (12)
