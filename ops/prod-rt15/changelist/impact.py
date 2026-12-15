"""RT15 §3.0 — what each body costs before and after the plan, by the REAL engine (the audit's own probe: the path
/api/calculate takes), on the local prod mirror loaded with prod's snapshot.

    DATABASE_URL=…/icb_prodmirror python impact.py <dir with all.json and rt15_prod.json> <out.json>

1. loads all.json into icb_prodmirror (the audit's loader; refuses any other database) and proves it column for column;
2. costs the 14 bodies as a quote opens on them, rear double door and rear single door, at one named standard size;
3. applies the plan on that same connection, in a transaction, and costs them again;
4. checks the move against the changed lines' own arithmetic, then ROLLS BACK: the mirror keeps prod's rows.
"""
from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[2] / "backend")]
from plan import ICE_MEDIUM, MEAT, Draft, build, cents, stop  # noqa: E402

# One standard size per body: a size the costing audit already compares with Burt's workbook (the packs); the two
# Meat Hangers have no pack, so a common delivery size of each.
SIZE = {19: (2.31, 1.68, 1.39), 20: (4.2, 2.5, 2.4), 21: (6.5, 2.6, 2.56), 25: (2.3, 1.8, 1.8), 26: (4.2, 2.3, 2.3),
        27: (7.5, 2.6, 2.56), 16: (3.2, 2.1, 2.0), 17: (4.2, 2.3, 2.26), 18: (6.7, 2.6, 2.6), 36: (4.2, 2.3, 2.3),
        12: (6.5, 2.6, 2.6), 34: (2.3, 1.2, 1.6), 37: (4.2, 2.3, 2.2), 24: (8.0, 2.6, 2.1)}


def scenario(body: int, door: str, golden: dict, probe):
    from dataclasses import replace
    from tools.costing_audit.runner import scenario_from_golden
    from tools.costing_audit.scenarios import PanelSpec, Scenario
    length, width, height = SIZE[body]
    if body in golden:
        return replace(golden[body][door], length=length, width=width, height=height)
    masters = {m["name"].strip().upper(): m for m in probe.masters(body)}
    panels = {}
    for p in ("FRONT", "DRD", "SRD", "SIDES", "ROOF", "FLOOR"):
        on = next((k for k in ("PU", "EPS") if (masters.get(f"{p} {k}") or {}).get("default")), None)
        if p in ("DRD", "SRD"):                       # the chosen door only, insulated as the other panels are
            if p.lower() != door:
                panels[p] = PanelSpec("none", 0.0)
                continue
            on = on or "PU"
        panels[p] = PanelSpec(on.lower(), float(masters[f"{p} {on}"]["variable_value"] or 0)) if on else PanelSpec("none", 0.0)
    return Scenario(id=f"rt15-{body}-{door}", pack="rt15", sheet="", trailer_id=body, variant=door, length=length,
                    width=width, height=height, door=door, foam="32D", panels=panels, flags={}, foam_explicit=False)


def goldens() -> dict:
    from tools.costing_audit.runner import scenario_from_golden
    out: dict = {}
    for f in sorted((HERE.parents[2] / "backend/tests/costing_audit/golden").glob("*/*.json")):
        if f.name.startswith("_") or f.parent.name == "smoke":
            continue
        for g in json.loads(f.read_text(encoding="utf-8"))["scenarios"]:
            sc = scenario_from_golden(g["scenario"])
            if sc.variant in ("drd", "srd"):
                out.setdefault(sc.trailer_id, {}).setdefault(sc.variant, sc)
    return out


def opening_probe(session, drafts: dict):
    """The audit's probe, opening each body on the choices its settings draft makes (as the costing page does)."""
    from tools.costing_audit.mes_probe import MesProbe

    class Probe(MesProbe):
        """The audit's probe, plus the draft's radio choices that have no option row (Ice Medium's floor)."""
        def build_payload(self, sc):
            payload, unmatched, notes = super().build_payload(sc)
            names = {m["id"]: m["name"] for m in self.masters(sc.trailer_id)}
            for n in drafts[sc.trailer_id].flags:
                bound = n.get("flagBindingId")
                if bound is None:                       # a choice with no option row (Ice Medium's floor)
                    payload["flag_overrides"].setdefault(n["label"], bool(n.get("flagValue")))
                elif re.search(r"ply|pheno|finn", n["label"], re.I):
                    on = bool(n.get("flagValue"))       # a bound board choice opens as the body's draft says
                    payload["body_option_selections"][str(bound)] = on
                    for alias in {n["label"], n.get("flagBindingName"), names.get(bound)} - {None, ""}:
                        payload["flag_overrides"][alias] = on
                else:                                   # a bound option answers to its draft label too
                    sel = payload["body_option_selections"].get(str(bound))
                    if sel is not None:
                        payload["flag_overrides"].setdefault(n["label"], sel)
            return payload, unmatched, notes
    return Probe(session=session)


def cost_all(conn, plan: dict, drafts: dict, golden: dict) -> dict:
    from sqlalchemy.orm import Session
    with Session(bind=conn, join_transaction_mode="create_savepoint") as s:
        probe, out = opening_probe(s, drafts), {}
        for b in plan["bodies"]:
            for door in ("drd", "srd"):
                out[(b["id"], door)] = probe.cost(scenario(b["id"], door, golden, probe))
        return out


def apply(conn, plan: dict) -> None:
    """The plan's rows, on the mirror only, for costing; the guarded tool that writes prod is the build phase's."""
    from sqlalchemy import text
    ids = {}
    cat = conn.execute(text("select category_id, manufacture_sub_category from icb_costings.materials "
                            "where name ~* 'plywood' group by 1, 2 order by count(*) desc limit 1")).one()
    for m in plan["materials"]["create"]:
        ids[m["name"]] = conn.execute(text(
            "insert into icb_costings.materials (name, category_id, unit_of_measure, price_per_unit, is_active, "
            "manufacture_sub_category) values (:n, :c, :u, :p, true, :s) returning id"),
            {"n": m["name"], "c": cat[0], "u": m["unit"], "p": m["price"], "s": cat[1]}).scalar_one()
    for m in plan["materials"]["reuse"]:
        ids[m["name"]] = m["id"]
        conn.execute(text("update icb_costings.materials set name=:n, unit_of_measure=:u, price_per_unit=:p where id=:i"),
                     {"n": m["name"], "u": m["unit"], "p": m["price"], "i": m["id"]})
    for r in plan["changes"]:
        new = r["new"]
        if new is None:
            n = conn.execute(text("delete from icb_costings.bill_of_materials where id=:i"), {"i": r["bom_id"]}).rowcount
        else:
            mid = ids.get(new["material"], new.get("material_id"))
            n = conn.execute(text("update icb_costings.bill_of_materials set material_id=:m, formula_expression=:f, "
                                  "unit_price_override=:o where id=:i"),
                             {"m": mid, "f": new["formula"], "o": new["own_price"], "i": r["bom_id"]}).rowcount
            if new.get("conditions") == []:
                conn.execute(text("update icb_costings.bill_of_materials set bom_conditions=null where id=:i"),
                             {"i": r["bom_id"]})
        if n != 1:
            stop(f"line {r['bom_id']} is not on the mirror: the snapshot and the plywood read disagree")


def main(argv: list[str]) -> int:
    folder, out_path = Path(argv[0]), Path(argv[1])
    if not os.environ.get("DATABASE_URL", "").rstrip("/").endswith("/icb_prodmirror"):
        stop("DATABASE_URL must be the local icb_prodmirror")
    from app.database import engine
    from tools.costing_audit.mes_snapshot import check_fidelity, load_snapshot
    prod = json.loads((folder / "rt15_prod.json").read_text(encoding="utf-8"))
    plan = build(prod)
    drafts = {d["trailer_type_id"]: Draft(d["draft"]) for d in prod["drafts"]}
    quiet = lambda *_: None  # noqa: E731
    load_snapshot(folder / "all.json", allow_non_test_db=True, log=quiet)
    wrong = check_fidelity(folder / "all.json", log=quiet)
    if wrong:
        stop(f"the mirror is not prod's snapshot: {wrong[:3]}")
    print("the mirror = prod's snapshot, column for column")
    golden = goldens()
    with engine.connect() as conn:
        txn = conn.begin()
        before = cost_all(conn, plan, drafts, golden)
        apply(conn, plan)
        for move in plan["radio"]:                      # Meat Hanger Large opens on its 21 mm choice
            for n in drafts[move["body_id"]].flags:
                if n["id"] in (move.get("off"), move.get("on")):
                    n["flagValue"] = int(n["id"] == move["on"])
        after = cost_all(conn, plan, drafts, golden)
        txn.rollback()
    changed = {r["bom_id"]: r for r in plan["changes"]}
    rows = []
    for b in plan["bodies"]:
        row = {**b, "size": SIZE[b["id"]]}
        for door in ("drd", "srd"):
            x, y = before[(b["id"], door)], after[(b["id"], door)]
            lines = {ln.bom_id: ln for ln in y.lines if not ln.excluded}
            old = {ln.bom_id: ln for ln in x.lines if not ln.excluded}
            moved = {i for i in set(lines) | set(old)
                     if abs((lines[i].total if i in lines else 0) - (old[i].total if i in old else 0)) > 0.004}
            if not moved <= set(changed):
                stop(f"{b['name']}: lines outside the plan moved: {sorted(moved - set(changed))}")
            boards = [(ln.bom_id, ln.desc) for ln in y.lines if not ln.excluded and ln.section == "FLOOR" and ln.qty
                      and re.search(r"ply|pheno", ln.desc, re.I)]
            if len(boards) != 1:
                stop(f"{b['name']} {door}: {len(boards)} floor boards on the costing: {boards}")
            floor = [ln for i, ln in lines.items() if i in changed and changed[i]["kind"] == "floor"]
            if len(floor) != 1 or abs(floor[0].price - changed[floor[0].bom_id]["new"]["price"]) > 0.005:
                stop(f"{b['name']} {door}: the new floor line did not cost as planned: {floor}")
            row[door] = {"before": cents(x.grand_total), "after": cents(y.grand_total),
                         "move": cents(y.grand_total - x.grand_total),
                         "floor_m2": round(floor[0].qty, 3),
                         "moved": [{"bom_id": i, "section": changed[i]["section"], "kind": changed[i]["kind"],
                                    "before": cents(old[i].total) if i in old else 0.0,
                                    "after": cents(lines[i].total) if i in lines else 0.0} for i in sorted(moved)],
                         "sections": {k: cents(v - x.sections.get(k, 0)) for k, v in y.sections.items()
                                      if abs(v - x.sections.get(k, 0)) > 0.004}}
        rows.append(row)
    out_path.write_text(json.dumps({"plan": plan, "impact": rows}, indent=1, ensure_ascii=False), encoding="utf-8")
    for r in rows:
        print(f"  {r['name']:<26} {r['size'][0]:>5} x {r['size'][1]} x {r['size'][2]:<5} "
              + "   ".join(f"{d}: R {r[d]['before']:>10,.2f} -> R {r[d]['after']:>10,.2f} ({r[d]['move']:>+9,.2f})"
                           for d in ("drd", "srd")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
