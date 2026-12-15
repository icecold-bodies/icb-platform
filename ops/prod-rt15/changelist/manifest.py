"""RT15 build — the manifest the tool applies, written from the plan (plan.py) and Burt's answers.

    python manifest.py <prod read .json> <answers.yaml> <manifest.yaml>
    python manifest.py --trim <rt15_prod.json> <prod read .json>       what the builder reads, nothing else

One manifest, every value a guard: each entry carries the row's exact value as the prod read saw it
(backend/tools/audit_pricing_corrections.py refuses the whole run when one of them moved). The file is written by this
script only, byte for byte the same from the same read and answers; nobody edits it by hand.

The trimmed read is what git keeps: materials, template lines, who refers to them and the 14 Settings drafts. The
live costings (quote numbers) of the full read stay on the laptop.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[2] / "backend")]
from plan import build, conditions, stop  # noqa: E402

KEEP = ("about", "database", "read_at", "materials", "lines", "references", "drafts")
LISTS = ("materials", "changes", "remove", "draft_edits", "unchanged")
FINDING = {"floor": "F floors", "floor choice": "F floors", "floor choice removed": "F floors", "meat sides": "S meat sides",
           "explosive rear doors": "D explosive rear doors", "kick plates removed": "K laminated kick plates"}


def trim(prod: dict) -> dict:
    return {k: prod[k] for k in KEEP}


def stored_draft(prod: dict, body: int) -> str:
    """The draft exactly as prod stores it, rebuilt from the read and proven by its sha256."""
    from tools.audit_pricing_corrections import _sha
    d = next(x for x in prod["drafts"] if x["trailer_type_id"] == body)
    text = json.dumps({k: v for k, v in d["draft"].items() if k != "other_keys"})
    if d["draft"].get("other_keys") or _sha(text) != d["sha256"]:
        stop(f"the draft of body {body} cannot be rebuilt byte for byte from the read")
    return text


def draft_edits(prod: dict, plan: dict) -> list[dict]:
    from dataclasses import replace
    from tools.audit_pricing_corrections import DraftEdit, GuardMismatch, _sha, edit_draft
    out = []
    for body in sorted({m["body_id"] for m in plan["radio"]}):
        moves = [m for m in plan["radio"] if m["body_id"] == body]
        text = stored_draft(prod, body)
        rules = json.loads(text).get("itemRules") or {}
        nodes = [n for m in moves for n in m.get("nodes", [])]
        flags = {m[k]: v for m in moves if m["what"] == "default moves" for k, v in (("off", (1, 0)), ("on", (0, 1)))}
        # the Settings page keeps its own copy of a line's rule: it goes with the line, or with the line's own rule
        gone = [str(r["bom_id"]) for r in plan["changes"] if r["body_id"] == body and str(r["bom_id"]) in rules
                and (r["new"] is None or r["new"].get("conditions") == [])]
        e = DraftEdit("R radio choices", body, moves[0]["body"], _sha(text), "?", tuple(nodes), tuple(gone),
                      tuple((k, a, b) for k, (a, b) in flags.items()))
        try:
            edit_draft(text, e)
            stop(f"draft of body {body}: the edit was not checked")
        except GuardMismatch as g:               # the one thing missing is the hash this call is here to learn
            if len(g.problems) != 1 or "hashes to" not in g.problems[0]:
                stop("; ".join(g.problems))
        new = _edited(text, e)
        edit_draft(text, replace(e, new_sha256=_sha(new)))
        out.append({"finding": e.finding, "body_id": body, "body": e.body, "current_sha256": e.current_sha256,
                    "new_sha256": _sha(new), **({"remove_nodes": nodes} if nodes else {}),
                    **({"remove_rules": gone} if gone else {}), **({"flag_values": {k: [a, b] for k, (a, b) in flags.items()}}
                                                                   if flags else {})})
    return out


def _edited(text: str, e) -> str:
    """The same edit, made here independently of the tool's own code."""
    d = json.loads(text)
    for nid in e.remove_nodes:
        parent = d["nodes"].pop(nid)["parentId"]
        d["nodes"][parent]["childIds"] = [c for c in d["nodes"][parent]["childIds"] if c != nid]
    d["itemRules"] = {k: v for k, v in d["itemRules"].items() if k not in e.remove_rules}
    for nid, _old, new in e.flag_values:
        d["nodes"][nid]["flagValue"] = new
    return json.dumps(d)


def manifest(prod: dict, answers: dict) -> dict:
    plan = build(prod, answers)
    mats, lines = {m["id"]: m for m in prod["materials"]}, {ln["id"]: ln for ln in prod["lines"]}
    changes, remove, materials = [], [], []
    for r in plan["changes"]:
        ln, finding = lines[r["bom_id"]], FINDING[r["kind"]]
        head = {"finding": finding, "body_id": r["body_id"], "body": r["body"], "section": r["section"],
                "bom_id": r["bom_id"], "line": r["now"]["material"]}
        if r["new"] is None:
            remove.append({**head, "current": {
                "material_id": ln["material_id"], "formula_expression": ln["formula_expression"],
                "unit_price_override": ln["unit_price_override"], "waste_percentage": ln["waste_percentage"],
                "bom_conditions": conditions(ln) or None, "sort_order": ln["sort_order"], "is_body_option": False}})
            continue
        new, out = r["new"], []
        if new.get("material_id") != ln["material_id"]:
            out.append(("material_id", {"id": ln["material_id"], "name": r["now"]["material"]},
                        {"id": new.get("material_id"), "name": new["material"]}))
        if new["formula"] != ln["formula_expression"]:
            out.append(("formula_expression", ln["formula_expression"], new["formula"]))
        if new["own_price"] != ln["unit_price_override"]:
            out.append(("unit_price_override", ln["unit_price_override"], new["own_price"]))
        if new.get("conditions") == []:
            out.append(("bom_conditions", conditions(ln), None))
        changes += [{**head, "field": f, "current": a, "new": b} for f, a, b in out]
    on = lambda name: sorted(r["bom_id"] for r in plan["changes"] if r["new"] and r["new"]["material"] == name)  # noqa: E731
    for m in plan["materials"]["create"]:
        was = {(mats[r["now"]["material_id"]]["category_id"]) for r in plan["changes"] if r["bom_id"] in on(m["name"])}
        if len(was) != 1:
            stop(f"{m['name']}: its lines' records are in categories {sorted(was)}; one is needed for the new record")
        materials.append({"finding": "M FINN records", "action": "create", "used_by": on(m["name"]), "new": {
            "name": m["name"], "unit_of_measure": m["unit"], "price_per_unit": m["price"], "category_id": was.pop(),
            "manufacture_sub_category": "PLYWOODS + TIMBER"}})
    for m in plan["materials"]["reuse"]:
        cur = {**m["was"], "is_active": True}
        new = {"name": m["name"], "unit_of_measure": m["unit"], "price_per_unit": m["price"]}
        materials.append({"finding": "M FINN records", "action": "update", "material_id": m["id"], "used_by": on(m["name"]),
                          "current": cur, "new": {k: v for k, v in new.items() if cur[k] != v}})
    for m in plan["materials"]["retire"]:
        rec = mats[m["id"]]
        materials.append({"finding": "N leftover records", "action": "retire", "material_id": m["id"], "current": {
            "name": rec["name"], "unit_of_measure": rec["unit_of_measure"], "price_per_unit": rec["price_per_unit"],
            "is_active": True}})
    # what each new price rests on but nothing here writes: the line's other columns, and a record used as it is
    written, unchanged = {(c["bom_id"], c["field"]) for c in changes}, []
    for r in plan["changes"]:
        if r["new"] is not None:
            ln = lines[r["bom_id"]]
            vals = {"material_id": ln["material_id"], "formula_expression": ln["formula_expression"],
                    "unit_price_override": ln["unit_price_override"], "waste_percentage": ln["waste_percentage"],
                    "bom_conditions": conditions(ln) or None}
            unchanged.append({"bom_id": ln["id"], "values": {k: v for k, v in vals.items() if (ln["id"], k) not in written}})
    ours = {m.get("material_id") for m in materials}
    for mid in sorted({r["new"]["material_id"] for r in plan["changes"] if r["new"] and r["new"].get("material_id")} - ours):
        unchanged.append({"material_id": mid, "values": {k: mats[mid][k] for k in ("name", "unit_of_measure", "price_per_unit",
                                                                                  "is_active")}})
    return {"plan": plan, "materials": materials, "changes": changes, "remove": remove,
            "draft_edits": draft_edits(prod, plan), "unchanged": unchanged}


def render(prod: dict, answers: dict) -> str:
    m = manifest(prod, answers)
    q = lambda v: json.dumps(v, ensure_ascii=False)  # noqa: E731
    given = {k: v for k, v in answers.items() if v is not None}
    L = ["# RT15: the FINN / Birch plywood changeover. WRITTEN BY ops/prod-rt15/changelist/manifest.py: do not edit.",
         f"# From the prod read of {prod['read_at']} and Burt's answers: "
         + (", ".join(f"{k}={v}" for k, v in m["plan"]["answers"].items() if k in given) or "none yet (today's prices held)") + ".",
         "# Tool: backend/tools/audit_pricing_corrections.py (dry-run by default; --apply; --revert <journal>).",
         f"note: {q('RT15 FINN plywood changeover, December 2026')}"]

    def entries(key: str, rows: list[dict]):
        L.append(f"{key}:")
        for r in rows:
            for i, (k, v) in enumerate(r.items()):
                L.append(f"  {'- ' if i == 0 else '  '}{k}: {q(v)}")
    for key in LISTS:
        entries(key, m[key])
    return "\n".join(L) + "\n"


def main(argv: list[str]) -> int:
    if argv[0] == "--trim":
        prod = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
        Path(argv[2]).write_text(json.dumps(trim(prod), ensure_ascii=False, separators=(",", ":")) + "\n",
                                 encoding="utf-8", newline="\n")
        return 0
    import yaml
    prod = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
    answers = yaml.safe_load(Path(argv[1]).read_text(encoding="utf-8")) or {}
    text = render(prod, answers)
    Path(argv[2]).write_text(text, encoding="utf-8", newline="\n")
    doc = yaml.safe_load(text)
    print(f"{argv[2]}: " + ", ".join(f"{len(doc[k])} {k}" for k in LISTS))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
