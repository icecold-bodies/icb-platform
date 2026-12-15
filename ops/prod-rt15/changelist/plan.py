"""RT15 §3.0 — the FINN / Birch change list, computed from prod's own rows (rt15_prod.json), never from the snapshot's.

One pure function, build(prod) -> plan: every line to change with its current value and its new one, the materials to
create / re-use / retire, the lines left alone and why, and the flags Burt, the BA or Michael must settle. It refuses
(SystemExit) rather than guess: a body with no floor line switched on by default, or with two; a formula it cannot
standardise; a price that would fall anywhere but the meat sides.

The targets are the dispatch's (RT15, 14 Dec 2026), word for word; the rules are its ratified defaults:
  * the FINN list price per m2; never below the line's current prod price, except the meat sides' intended 6 -> 4 mm;
  * one material per thickness, "<n>MM FINN PLYWOOD", m2; a line is read by its FORMULA, never by the unit field;
  * Michael's radio choices are his: a line that is only a choice (not the default) keeps its place in the radio.

Burt's five questions (RT15_RULING_1) are the `answers`: AS_SENT is the list he signs (question 1 shown at the list
price, the rest as today); HOLD is what is applied for a question he has not answered: today's price stays.
"""
from __future__ import annotations

import json
import re

SHEET_M2 = 2.44 * 1.22                     # one board, 2440 x 1220 mm
FINN = {4: 164.42, 9: 296.29, 12: 306.17, 18: 402.61, 21: 487.10}         # R/m2, the list Burt signs
FINN_SHEET = {4: 489.45, 9: 882.00, 12: 911.40, 18: 1198.50, 21: 1450.00}  # R per sheet
FLOOR = {19: 9, 20: 12, 21: 21, 25: 9, 26: 12, 27: 21, 16: 12, 17: 18, 18: 18, 12: 21, 36: 12, 34: 12, 37: 18, 24: 18}
MEAT, EXPLOSIVE, ICE_MEDIUM = (12, 36), (34, 37, 24), 17
MANNI_CB, MANNI_FLOOR = 3, 298
AS_SENT = {"q1_correct_2_3m_floors": True, "q2_explosive_floor_down": False, "q3_explosive_doors_down": False,
           "q4_remove_meat_pf_floor": False, "q5_manni_rigids_cb_mm": None}
HOLD = {**AS_SENT, "q1_correct_2_3m_floors": False}
ORDER = [19, 20, 21, 25, 26, 27, 16, 17, 18, 36, 12, 34, 37, 24]
PER_SHEET = re.compile(r"/\s*2\.9\d*\s*$")


def stop(msg: str):
    raise SystemExit(f"STOP [PLAN]: {msg}")


def cents(v: float) -> float:
    return round(float(v) + 1e-9, 2)


def thickness(name: str) -> float | None:
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*MM", name or "", re.I)
    return float(m.group(1).replace(",", ".")) if m else None


def is_finn(name: str) -> bool:
    return bool(re.search(r"finn|birch", name or "", re.I))


def per_m2_formula(formula: str) -> str:
    """The same area without the '/ 2.98' (boards): '((a)*(b))/2.98' -> '(a)*(b)'."""
    bare = PER_SHEET.sub("", formula.strip()).strip()
    if bare == formula.strip():
        stop(f"not a per-sheet formula: {formula!r}")
    if bare.startswith("(") and bare.endswith(")"):
        depth = 0
        for i, ch in enumerate(bare):
            depth += (ch == "(") - (ch == ")")
            if depth == 0:
                return bare[1:-1] if i == len(bare) - 1 else bare
    return bare


class Draft:
    """A body's settings draft: which radio choices it opens on."""

    def __init__(self, doc: dict | None):
        nodes = (doc or {}).get("nodes") or {}
        self.nodes = list(nodes.values()) if isinstance(nodes, dict) else list(nodes)
        self.flags = [n for n in self.nodes if n.get("type") == "flag"]

    def flag(self, cond: dict) -> dict | None:
        oid, name = cond.get("option_id"), str(cond.get("option") or "").strip().upper()
        for n in self.flags:
            if oid is not None and n.get("flagBindingId") == oid:
                return n
        return next((n for n in self.flags if name in (str(n.get("label") or "").strip().upper(),
                                                       str(n.get("flagBindingName") or "").strip().upper())), None)

    def emptied(self, gone: list[dict]) -> dict | None:
        """The folder these choices leave empty, when they are all it holds."""
        ids = {n["id"] for n in gone}
        return next(({"id": n["id"], "label": n["label"]} for n in self.nodes
                     if n.get("childIds") and set(n["childIds"]) == ids), None)

    def opens_on(self, conditions: list[dict]) -> bool | None:
        """Is a line with these conditions in a new quote as the body opens? None: a choice this draft does not know."""
        for c in conditions:
            n = self.flag(c)
            if n is None:
                return None
            if bool(n.get("flagValue")) != (str(c.get("equals", "Y")).upper() == "Y"):
                return False
        return True


def conditions(line: dict) -> list[dict]:
    v = line.get("bom_conditions")
    v = json.loads(v) if isinstance(v, str) and v.strip() else v
    return v or []


def was_on(line: dict, mats: dict) -> str:
    return f"{thickness(mats[line['material_id']]['name']):g} mm is the default"


def settle(answers: dict | None) -> dict:
    """Burt's answers over HOLD: an unanswered question (null) holds today's price; an unknown one is refused."""
    given = {k: v for k, v in (answers or {}).items() if v is not None}
    if set(given) - set(HOLD):
        stop(f"unknown question(s) {sorted(set(given) - set(HOLD))}")
    for k, v in given.items():
        if not (v in FINN and not isinstance(v, bool) if k.startswith("q5") else isinstance(v, bool)):
            stop(f"{k}: {v!r} is not an answer ({'a thickness of ' + str(sorted(FINN)) if k.startswith('q5') else 'true / false'})")
    return {**HOLD, **given}


def build(prod: dict, answers: dict | None = None) -> dict:
    ask = AS_SENT if answers is None else settle(answers)
    manni = ask["q5_manni_rigids_cb_mm"]
    targets = {**FLOOR, **({MANNI_CB: manni} if manni else {})}
    mats = {m["id"]: m for m in prod["materials"]}
    drafts = {d["trailer_type_id"]: Draft(d["draft"]) for d in prod["drafts"]}
    names = {ln["trailer_type_id"]: ln["body"] for ln in prod["lines"]}
    ours = [ln for ln in prod["lines"] if not ln["is_body_option"]
            and (ln["trailer_type_id"] in FLOOR or (manni and ln["id"] == MANNI_FLOOR))]
    masters = [ln for ln in prod["lines"] if ln["is_body_option"]]
    changes, same, flags, radio = [], [], [], []

    def price(ln) -> float:
        own = ln.get("unit_price_override")
        return float(own if own is not None else (mats[ln["material_id"]]["price_per_unit"] or 0))

    def row(ln) -> dict:
        m, formula = mats[ln["material_id"]], (ln["formula_expression"] or "").strip()
        sheet, fixed = bool(PER_SHEET.search(formula)), bool(re.fullmatch(r"\d+(\.\d+)?", formula))
        return {"bom_id": ln["id"], "body_id": ln["trailer_type_id"], "body": ln["body"], "section": ln["bom_section"],
                "now": {"material_id": m["id"], "material": m["name"], "unit_price_override": ln["unit_price_override"],
                        "price": price(ln), "basis": "each" if fixed else "per sheet" if sheet else "per m2",
                        "per_m2": price(ln) / (2.98 if sheet else 1), "formula": ln["formula_expression"],
                        "thickness": thickness(m["name"]), "conditions": conditions(ln)}}

    def switch(ln, mm: int, kind: str, *, may_fall: bool = False, hold: bool = False, note: str = "", flag: str = ""):
        r = row(ln)
        now, listed = r["now"], FINN[mm]
        new = {"material": f"{mm}MM FINN PLYWOOD", "thickness": mm, "price": listed, "own_price": None,
               "formula": per_m2_formula(now["formula"]) if now["basis"] == "per sheet" else now["formula"]}
        if hold:                                              # not answered: today's price, to the last digit
            new["price"] = new["own_price"] = now["per_m2"]
            flag, note = "", "; ".join(filter(None, [note, "today's price held until question 1 is answered"]))
        elif listed < cents(now["per_m2"]) and not may_fall:
            new["price"] = new["own_price"] = now["per_m2"]
            flag = (f"Today's R {now['per_m2']:.2f} is kept: it is above the {mm} mm list price. May it come down to the "
                    f"list's R {listed:.2f}?" + (f" {flag}" if flag else ""))
        r.update(kind=kind, new=new, delta=cents(new["price"] - now["per_m2"]), note=note, flag=flag)
        changes.append(r)
        return r

    # ── the floors ────────────────────────────────────────────────────────────
    for body, mm in targets.items():
        floors = [ln for ln in ours if ln["trailer_type_id"] == body and ln["bom_section"] == "FLOOR"
                  and re.search(r"ply|pheno", mats[ln["material_id"]]["name"], re.I)]
        if not floors:
            stop(f"body {body} ({names.get(body)}): no plywood floor line")
        d = drafts.get(body) or Draft(None)
        state = {ln["id"]: (True if not conditions(ln) else d.opens_on(conditions(ln))) for ln in floors}
        on = [ln for ln in floors if state[ln["id"]]]
        if len(on) != 1:
            stop(f"{floors[0]['body']}: {len(on)} plywood floor lines are on when a quote opens (lines "
                 f"{[(ln['id'], state[ln['id']]) for ln in floors]}); one is needed to switch")
        # a choice that already IS the target board (Michael's 21 mm on Meat Hanger Large) is the one to open on: the
        # default moves to it; the line now on by default stays a choice, at its own thickness
        ready = [ln for ln in floors if ln is not on[0] and is_finn(mats[ln["material_id"]]["name"])
                 and thickness(mats[ln["material_id"]]["name"]) == mm and body != ICE_MEDIUM]
        keep = ready[0] if len(ready) == 1 else on[0]
        rest = [ln for ln in floors if ln is not keep]
        if keep is not on[0]:
            a, b = d.flag(conditions(on[0])[0]), d.flag(conditions(keep)[0])
            radio.append({"body_id": body, "body": keep["body"], "what": "default moves", "off": a["id"], "on": b["id"],
                          "off_label": a["label"], "on_label": b["label"],
                          "board_today": mats[on[0]["material_id"]]["name"]})
        r = row(keep)
        was = r["now"]["thickness"]
        bits = [] if keep is on[0] else [f"becomes the default board ({was_on(on[0], mats)} today)"]
        if r["now"]["basis"] == "per sheet":
            bits.append(f"was R {r['now']['price']:.2f} per sheet; now priced per m²")
        if was and was != mm:
            bits.append(f"{was:g} mm -> {mm} mm")
        flag = ""
        if body in (19, 25):
            flag = (f"Correct this floor from R {r['now']['per_m2']:.2f} to R {FINN[mm]:.2f} per m²? Today's price is "
                    f"{100 * r['now']['per_m2'] / FINN[mm]:.0f}% of the {mm} mm list price.")
        ch = switch(keep, mm, "floor", note="; ".join(bits), flag=flag, hold=body in (19, 25) and not ask["q1_correct_2_3m_floors"],
                    may_fall=body == EXPLOSIVE[0] and ask["q2_explosive_floor_down"])
        if body == ICE_MEDIUM:
            for ln in rest:
                x = row(ln)
                x.update(kind="floor choice removed", new=None, delta=None, flag="",
                         note="one board on this body")
                changes.append(x)
            if conditions(keep):
                gone = [d.flag(c) for ln in floors for c in conditions(ln)]
                radio.append({"body_id": body, "body": keep["body"], "what": "choices removed",
                              "nodes": [n["id"] for n in gone], "labels": [n["label"] for n in gone],
                              "folder": d.emptied(gone)})
                ch["new"]["conditions"] = []
                ch["note"] += "; on every quote, not a choice"
        else:
            for ln in rest:
                x, name = row(ln), mats[ln["material_id"]]["name"]
                t = x["now"]["thickness"]
                if is_finn(name) and t in FINN:
                    switch(ln, int(t), "floor choice", note=f"stays on offer as a choice, at the {t:g} mm list price")
                elif body in MEAT and ask["q4_remove_meat_pf_floor"]:
                    x.update(kind="floor choice removed", new=None, delta=None, flag="", note="FINN only on this body")
                    changes.append(x)
                    gone = d.flag(conditions(ln)[0])
                    radio.append({"body_id": body, "body": ln["body"], "what": "choices removed", "nodes": [gone["id"]],
                                  "labels": [gone["label"]], "folder": d.emptied([gone])})
                else:
                    x["why"] = "A choice in the floor radio (Michael's): left as it is."
                    same.append(x)

    # ── the meat sides, the explosive rear doors, the laminated kick plates ───
    for ln in ours:
        name, body, section = mats[ln["material_id"]]["name"], ln["trailer_type_id"], ln["bom_section"]
        ply = bool(re.search(r"ply", name, re.I))
        if body in MEAT and section == "SIDES" and ply:
            was = thickness(name)
            switch(ln, 4, "meat sides", may_fall=True, note="the one intended price drop; " + (
                f"{was:g} mm -> 4 mm" if was != 4 else "already named 4 mm"))
        elif body in EXPLOSIVE and re.search(r"laminated.*kick|kick.*laminated", name, re.I):
            r = row(ln)
            r.update(kind="kick plates removed", new=None, delta=None, flag="",
                     note="the metal kick plates stay")
            changes.append(r)
        elif body in EXPLOSIVE and section == "DRD" and ply and thickness(name) == 6:
            changes.append(_door(row(ln), mats, masters, ours, down=ask["q3_explosive_doors_down"]))
        elif section != "FLOOR" and ply and "kick" not in name.lower():
            r = row(ln)
            r["why"] = ("Already 4 mm PF: nothing to do." if body in EXPLOSIVE and section == "DRD" else
                        "Walls, roofs and other doors are not in the change: PF stays (Michael, 14 Dec).")
            same.append(r)

    order = ORDER + ([MANNI_CB] if manni else [])
    plan = {"answers": ask, "bodies": [{"id": b, "name": names[b], "floor_mm": targets[b]} for b in order],
            "changes": sorted(changes, key=lambda r: (order.index(r["body_id"]), r["section"] != "FLOOR", r["bom_id"])),
            "same": sorted(same, key=lambda r: (order.index(r["body_id"]), r["section"], r["bom_id"])), "flags": flags,
            "radio": radio}
    plan["materials"] = _materials(plan, prod, mats)
    _check(plan, targets)
    return plan


def _door(r: dict, mats: dict, masters: list[dict], ours: list[dict], *, down: bool) -> dict:
    """An explosive rear door: 6 mm -> 4 mm, still PF: the 4 mm PF record this body already uses (its single door, its
    walls), at today's price; `down` (question 3 answered yes): the record the other bodies' 4 mm PF lines are on."""
    now = r["now"]
    option_mats = {m["material_id"] for m in masters}
    pf4 = [m for m in mats.values() if thickness(m["name"]) == 4 and m["is_active"] and m["id"] not in option_mats
           and re.search(r"\bPF\b", m["name"]) and not is_finn(m["name"]) and "kick" not in m["name"].lower()]
    if not pf4:
        stop("no active 4 mm PF plywood record for the explosive rear doors")
    here = {ln["material_id"] for ln in ours if ln["trailer_type_id"] == r["body_id"]}
    best = min(pf4, key=lambda m: (m["id"] not in here, abs(float(m["price_per_unit"] or 0) - now["per_m2"]), m["id"]))
    in_use = {ln["material_id"] for ln in ours}
    low = min(float(m["price_per_unit"]) for m in pf4 if m["price_per_unit"] and m["id"] in in_use)
    if down:
        best = min((m for m in pf4 if m["id"] in in_use and cents(m["price_per_unit"] or 0) == cents(low)),
                   key=lambda m: (m["unit_of_measure"] != "m²", m["id"]))
        r.update(kind="explosive rear doors", delta=cents(low - now["per_m2"]), note="6 mm -> 4 mm, still PF", flag="",
                 new={"material": best["name"], "material_id": best["id"], "thickness": 4, "price": float(best["price_per_unit"]),
                      "own_price": None, "formula": now["formula"]})
        return r
    own = None if cents(best["price_per_unit"]) == cents(now["per_m2"]) else cents(now["per_m2"])
    r.update(kind="explosive rear doors", delta=0.0, note="6 mm -> 4 mm, still PF",
             new={"material": best["name"], "material_id": best["id"], "thickness": 4, "price": cents(now["per_m2"]),
                  "own_price": own, "formula": now["formula"]},
             flag=(f"Today's R {now['per_m2']:.2f} is kept. Other 4 mm PF lines are R {low:.2f}: may this door come down "
                   "to that?") if cents(low) < cents(now["per_m2"]) else "")
    return r


def _materials(plan: dict, prod: dict, mats: dict) -> dict:
    """The five records: re-use one only if NOTHING outside this change reads it, else create; then what is left unused."""
    leaving = {r["bom_id"] for r in plan["changes"]}
    users: dict[int, list] = {}
    for ln in prod["lines"]:
        users.setdefault(ln["material_id"], []).append(ln)
    other = {}                                                # material id -> what else points at it
    for ref in prod["references"]:
        if ref["target"].split(".")[-1] != "materials" or ref["table"].endswith("_history"):
            continue                                          # a line's number is not a material; a history row is no user
        for mid, n in ref["counts"].items():
            if n:
                other.setdefault(int(mid), []).append(f"{ref['table'].split('.')[-1]}.{ref['column']} x{n}")

    def bodies_of(lines) -> list[str]:
        return sorted({ln["body"] or f"a removed body (no. {ln['trailer_type_id']})" for ln in lines})

    def stays(mid: int) -> list:
        return [ln for ln in users.get(mid, []) if ln["id"] not in leaving]

    needed = sorted({r["new"]["thickness"] for r in plan["changes"] if r["new"] and "FINN" in r["new"]["material"]})
    create, reuse = [], []
    for mm in needed:
        name = f"{mm}MM FINN PLYWOOD"
        cands = [m for m in mats.values() if re.sub(r"\s", "", m["name"].upper()) == name.replace(" ", "") and m["is_active"]
                 and not stays(m["id"]) and m["id"] not in other and users.get(m["id"])]
        rec = {"name": name, "thickness": mm, "price": FINN[mm], "per_sheet": FINN_SHEET[mm], "unit": "m²"}
        if len(cands) == 1:
            m = cands[0]
            reuse.append({**rec, "id": m["id"], "was": {k: m[k] for k in ("name", "unit_of_measure", "price_per_unit")}})
        else:
            create.append(rec)
    ids = {r["name"]: r["id"] for r in reuse}
    for r in plan["changes"]:
        if r["new"] and r["new"]["material"] in ids:
            r["new"]["material_id"] = ids[r["new"]["material"]]
    taken = {r["new"].get("material_id") for r in plan["changes"] if r["new"]}
    retire, kept = [], []
    for mid in sorted({r["now"]["material_id"] for r in plan["changes"]} - taken):
        m, left = mats[mid], stays(mid)
        rec = {"id": mid, "name": m["name"], "unit": m["unit_of_measure"], "price": m["price_per_unit"]}
        if left or mid in other:
            kept.append({**rec, "used_by": bodies_of(left) + other.get(mid, [])})
        else:
            retire.append(rec)
    typos = [{"id": m["id"], "name": m["name"], "master": any(ln["is_body_option"] for ln in users.get(m["id"], [])),
              "used_by": bodies_of(users.get(m["id"], []))}
             for m in mats.values() if re.search(r"plyww", m["name"], re.I) and m["is_active"]
             and any(ln["trailer_type_id"] in FLOOR for ln in users.get(m["id"], []))]
    # FINN / Birch records no line uses today: leftovers of the same tangle
    idle = [{"id": m["id"], "name": m["name"], "unit": m["unit_of_measure"], "price": m["price_per_unit"], "idle": True}
            for m in mats.values() if is_finn(m["name"]) and m["is_active"] and not users.get(m["id"])
            and m["id"] not in other and m["id"] not in taken]
    return {"create": create, "reuse": reuse, "retire": retire + idle, "kept": kept, "typos": typos}


def _check(plan: dict, targets: dict) -> None:
    ask = plan["answers"]
    may_fall = {"meat sides"} | ({"explosive rear doors"} if ask["q3_explosive_doors_down"] else set())
    seen = [r["bom_id"] for r in plan["changes"]]
    if len(seen) != len(set(seen)):
        stop(f"a line is changed twice: {sorted(b for b in seen if seen.count(b) > 1)}")
    for r in plan["changes"]:
        if r["kind"] == "floor" and r["body_id"] == EXPLOSIVE[0] and ask["q2_explosive_floor_down"]:
            continue
        if r["new"] and r["kind"] not in may_fall and r["new"]["price"] < cents(r["now"]["per_m2"]):
            stop(f"line {r['bom_id']} would fall from {r['now']['per_m2']} to {r['new']['price']}")
    floors = {r["body_id"]: r["new"]["thickness"] for r in plan["changes"] if r["kind"] == "floor"}
    if floors != targets:
        stop(f"the floors do not match the targets: {floors}")
    for kind, want in (("meat sides", set(MEAT)), ("kick plates removed", set(EXPLOSIVE))):
        got = {r["body_id"] for r in plan["changes"] if r["kind"] == kind}
        if got != want:
            plan["flags"].append(f"{kind}: found on bodies {sorted(got)}, the dispatch names {sorted(want)}")
