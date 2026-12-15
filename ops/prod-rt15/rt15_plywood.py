"""RT15 §3.0 — the plywood on prod, for the FINN change list. READ ONLY; allow-listed reads only (G4).

The committed snapshot is October's and Michael has edited plywood prices by hand since (18 Nov), so the change list is
built from what prod holds NOW. Beside the 15-body pricing snapshot (the deployed exporter, run by rt15_discovery.sh)
this reads what that snapshot leaves out:

  * materials    every plywood / kick-plate material in the WHOLE catalogue (materials are global: one can only be
                 retired when no body at all uses it), with every BOM line on ANY body that uses or links it;
  * references   every other table column that points at one of those materials, or at one of the 14 bodies' plywood and
                 kick-plate lines: table, column and a count per id — never the referring row itself;
  * drafts       the 14 bodies' Settings-page drafts (the floor radio choices live there): the tree and its item rules;
                 never who saved it;
  * history      price and own-price changes to those materials / lines since 1 Oct 2026 (when and what, never who);
  * costings     the LIVE, non-repair costings on the 14 bodies: quote number, REV, status, created date, size, the two
                 totals, and the plywood / kick-plate lines as frozen. No customer, contact, rep, user, note or free-hand
                 text is read into the output.

Every key written is on an allow-list checked at import AND again on the finished document; one extra key, or an '@' in
any text, refuses the whole file. The database URL arrives in RT15_DB_URL (never printed); the session is read-only,
asserted here as well as by PGOPTIONS.

Usage (rt15_discovery.sh sets everything): python -I rt15_plywood.py <out.json>
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
from datetime import date, datetime
from decimal import Decimal

#: The 14 bodies of this lane, by id AND name (RHINORANGE, trailer 15, is out: RT15 dispatch).
BODIES = {12: "MEAT HANGER LARGE", 16: "ICECREAM BODY SMALL", 17: "ICECREAM BODY MEDIUM", 18: "ICECREAM BODY LARGE",
          19: "FREEZER 2.3 METER", 20: "FREEZER MEDIUM", 21: "FREEZER LARGE", 24: "EXPLOSIVE 4.9 AND UP",
          25: "CHILLER 2.3 METER", 26: "CHILLER MEDIUM", 27: "CHILLER LARGE", 34: "EXPLOSIVE UP TO 2.7",
          36: "MEAT HANGER SMALL-MEDIUM", 37: "EXPLOSIVE 2.7 TO 4.8"}
#: Names are unreliable (PLYWWOD, PHENO, SHATTER, "12MM FINN PLY FLOOR"): match wide, judge by the formula later.
PATTERN = r"ply|finn|birch|pheno|shatter|kick"
SINCE = "2026-10-01"

# ── the allow-lists: everything this script writes, and nothing else ─────────
MATERIAL = ("id", "name", "category_id", "unit_of_measure", "price_per_unit", "material_code", "sap_code", "size",
            "manufacture_sub_category", "last_updated", "is_active")
LINE = ("id", "trailer_type_id", "material_id", "body_option_linked_id", "bom_section", "bom_section_id", "sort_order",
        "formula_expression", "waste_percentage", "unit_price_override", "price_updated_at", "is_body_option",
        "body_option_default", "body_option_group", "selection_mode", "selection_group", "bom_conditions",
        "calc2_default_excluded")
LINE_EXTRA = ("body", "body_active")
PRICE_HISTORY = ("id", "material_id", "old_price", "new_price", "changed_date")
OVERRIDE_HISTORY = ("id", "bom_id", "old_price", "new_price", "changed_at")
COSTING = ("quote_number", "rev", "latest", "trailer_type_id", "status", "created", "accepted", "length", "width",
           "height", "cost_total", "selling_price", "lines")
ITEM = ("bom_id", "category", "material", "formula", "quantity", "unit_price", "line_cost", "section_multiplier",
        "excluded", "excluded_by")
DRAFT_NODE = ("id", "type", "label", "parentId", "childIds", "folderMode", "folderValue", "selectionMode",
              "selectionValue", "flagMode", "flagValue", "flagBindingName", "flagBindingId", "sourceCategoryId",
              "sourceCategoryKey", "flagVarDefault")
DRAFT_TOP = ("nextId", "rootIds", "nodes", "itemRules")
CALC_READ = ("id", "quote_number", "trailer_type_id", "status", "created_at", "approved_at", "dimensions_json",
             "result_json")

_PERSONAL = re.compile(r"customer|contact|user|email|phone|tel\b|address|\brep\b|sales|notes|vehicle|registration|"
                       r"delivery|payment|_by$|attestation|reason|supplier", re.I)
_NOT_A_PERSON = {"excluded_by"}          # 'condition' / 'user' / 'optional_section': WHY a line is out, never who


def assert_allowlist_clean(*lists) -> None:
    """Refuse an allow-list that names anything personal-looking (G4). Runs at import and in its own test."""
    for lst in lists:
        for k in lst:
            if _PERSONAL.search(str(k)) and k not in _NOT_A_PERSON:
                raise RuntimeError(f"allow-list carries a personal-looking column or key: {k!r}")


assert_allowlist_clean(MATERIAL, LINE, LINE_EXTRA, PRICE_HISTORY, OVERRIDE_HISTORY, COSTING, ITEM, DRAFT_NODE,
                       DRAFT_TOP, CALC_READ)


def _plain(v):
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, Decimal):
        return float(v)
    return v


def _rows(conn, sql: str, params=()) -> list[dict]:
    cur = conn.execute(sql, params)
    names = [d[0] for d in cur.description]
    return [{n: _plain(v) for n, v in zip(names, r)} for r in cur.fetchall()]


def _cols(prefix: str, names) -> str:
    return ", ".join(f"{prefix}.{n}" for n in names)


# ── the reads ────────────────────────────────────────────────────────────────
def read_bodies(conn) -> None:
    have = {r["id"]: r["name"] for r in _rows(conn, "SELECT id, name FROM icb_costings.trailer_types "
                                                    "WHERE id = ANY(%s)", (list(BODIES),))}
    bad = [f"{i}: expected {n!r}, prod has {have.get(i)!r}" for i, n in BODIES.items() if have.get(i) != n]
    if bad:
        raise SystemExit("BODIES: " + "; ".join(bad))


def read_materials(conn) -> list[dict]:
    return _rows(conn, f"SELECT {_cols('m', MATERIAL)} FROM icb_costings.materials m WHERE m.name ~* %s ORDER BY m.id",
                 (PATTERN,))


def read_lines(conn, material_ids: list[int]) -> list[dict]:
    """Every BOM line, on ANY body, that uses or links one of the materials."""
    return _rows(conn, f"SELECT {_cols('b', LINE)}, t.name AS body, t.is_active AS body_active "
                       "FROM icb_costings.bill_of_materials b "
                       "LEFT JOIN icb_costings.trailer_types t ON t.id = b.trailer_type_id "
                       "WHERE b.material_id = ANY(%s) OR b.body_option_linked_id = ANY(%s) "
                       "ORDER BY b.trailer_type_id, b.bom_section_id, b.sort_order, b.id",
                 (material_ids, material_ids))


_FKS = """
SELECT n.nspname AS s, c.relname AS t, a.attname AS c, fn.nspname || '.' || fc.relname AS target
  FROM pg_constraint k
  JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_class fc ON fc.oid = k.confrelid JOIN pg_namespace fn ON fn.oid = fc.relnamespace
  JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
 WHERE k.contype = 'f' AND array_length(k.conkey, 1) = 1 AND fn.nspname = 'icb_costings'
   AND fc.relname IN ('materials', 'bill_of_materials')"""
# columns NAMED like a reference but with no constraint (a database can be missing one): reported apart, as name-only
_NAMED = """
SELECT table_schema AS s, table_name AS t, column_name AS c,
       CASE WHEN column_name ~ 'bom' OR column_name ~ 'master_id$' THEN 'icb_costings.bill_of_materials'
            ELSE 'icb_costings.materials' END AS target
  FROM information_schema.columns
 WHERE table_schema IN ('icb_costings', 'icb_mes') AND data_type IN ('integer', 'bigint')
   AND column_name ~ '(^|_)(material_id|bom_id|bom_line_id|bom_item_id|option_master_id|linked_id)$'"""


def read_references(conn, material_ids: list[int], bom_ids: list[int]) -> list[dict]:
    """Who else points at these ids: table, column, {id: count}. Counts only, never a referring row."""
    fks = {(r["s"], r["t"], r["c"]): (r["target"], "foreign key") for r in _rows(conn, _FKS)}
    for r in _rows(conn, _NAMED):
        fks.setdefault((r["s"], r["t"], r["c"]), (r["target"], "name only"))
    out = []
    for (s, t, c), (target, how) in sorted(fks.items()):
        if (s, t) == ("icb_costings", "bill_of_materials") and c == "material_id":
            continue                                             # read_lines lists those in full
        ids = material_ids if target.endswith(".materials") else bom_ids
        q = '"' + s + '"."' + t + '"'
        got = _rows(conn, f'SELECT "{c}" AS id, count(*) AS n FROM {q} WHERE "{c}" = ANY(%s) GROUP BY 1 ORDER BY 1', (ids,))
        out.append({"table": f"{s}.{t}", "column": c, "target": target, "how": how,
                    "counts": {str(r["id"]): r["n"] for r in got}})
    return out


def clean_draft(raw: str) -> dict:
    """The tree and its item rules, allow-listed keys only; `other_keys` names what was left out (names, not values)."""
    p = json.loads(raw) if raw else {}
    other: set = {k for k in p if k not in DRAFT_TOP}
    nodes = {}
    for key, node in (p.get("nodes") or {}).items():
        other |= {f"node.{k}" for k in node if k not in DRAFT_NODE}
        nodes[key] = {k: node[k] for k in node if k in DRAFT_NODE}
    rules = {}
    for key, rule in (p.get("itemRules") or {}).items():
        conds = [{k: c.get(k) for k in ("option", "equals", "option_id") if k in c}
                 for c in (rule.get("conditions") or []) if isinstance(c, dict)] if isinstance(rule, dict) else []
        rules[key] = {"mode": rule.get("mode") if isinstance(rule, dict) else None, "conditions": conds}
    return {"nextId": p.get("nextId"), "rootIds": p.get("rootIds"), "nodes": nodes, "itemRules": rules,
            "other_keys": sorted(other)}


def read_drafts(conn) -> list[dict]:
    out = []
    for r in _rows(conn, "SELECT trailer_type_id, payload, updated_at FROM icb_costings.configurator_drafts "
                         "WHERE trailer_type_id = ANY(%s) ORDER BY 1", (list(BODIES),)):
        raw = r["payload"] if isinstance(r["payload"], str) else json.dumps(r["payload"])
        out.append({"trailer_type_id": r["trailer_type_id"], "updated_at": r["updated_at"], "chars": len(raw),
                    "sha256": hashlib.sha256(raw.encode("utf-8")).hexdigest(), "draft": clean_draft(raw)})
    return out


def read_history(conn, material_ids: list[int], bom_ids: list[int]) -> dict:
    return {
        "material_prices": _rows(conn, f"SELECT {_cols('h', PRICE_HISTORY)} FROM icb_costings.price_history h "
                                       "WHERE h.material_id = ANY(%s) AND h.changed_date >= %s ORDER BY h.id",
                                 (material_ids, SINCE)),
        "own_prices": _rows(conn, f"SELECT {_cols('h', OVERRIDE_HISTORY)} FROM icb_costings.bom_override_history h "
                                  "WHERE h.bom_id = ANY(%s) AND h.changed_at >= %s ORDER BY h.id", (bom_ids, SINCE))}


def _num(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    return v


def costing_from_row(r: dict, bom_ids: set) -> dict:
    """One live costing as this report may carry it. A free-hand line (its text is typed by a person) is never read."""
    try:
        j = json.loads(r["result_json"]) if r["result_json"] else {}
    except (ValueError, TypeError):
        j = {}
    j = j if isinstance(j, dict) else {}
    try:
        d = json.loads(r["dimensions_json"]) if r["dimensions_json"] else {}
    except (ValueError, TypeError):
        d = {}
    d = d if isinstance(d, dict) else {}
    lines = []
    for i in j.get("items") or []:
        if not isinstance(i, dict) or i.get("free_hand") or not isinstance(i.get("bom_id"), int):
            continue
        if i["bom_id"] in bom_ids or re.search(PATTERN, str(i.get("material") or ""), re.I):
            if i["bom_id"] <= 0:
                continue
            lines.append({k: i.get(k) for k in ITEM})
    try:
        version = max(int(j.get("version", 1) or 1), 1)
    except (TypeError, ValueError):
        version = 1
    return {"quote_number": r["quote_number"], "rev": version - 1, "latest": True,
            "trailer_type_id": r["trailer_type_id"], "status": r["status"], "created": str(r["created_at"])[:10],
            "accepted": r["approved_at"] is not None, "length": _num(d.get("length")), "width": _num(d.get("width")),
            "height": _num(d.get("height")), "cost_total": _num(j.get("grand_total")),
            "selling_price": _num(j.get("selling_price")), "lines": lines, "_id": r["id"], "_created": r["created_at"]}


def mark_latest(costings: list[dict]) -> list[dict]:
    """The Latest rule (RT10): the highest version of a quote number; a tie goes to the newer row, then the higher id."""
    best: dict = {}
    for c in costings:
        key = (c["rev"], str(c["_created"] or ""), c["_id"])
        q = c["quote_number"]
        if q is not None and (q not in best or key > best[q][0]):
            best[q] = (key, c["_id"])
    for c in costings:
        c["latest"] = c["quote_number"] is None or best[c["quote_number"]][1] == c["_id"]
    return [{k: v for k, v in c.items() if not k.startswith("_")} for c in costings]


def read_costings(conn, bom_ids: set) -> list[dict]:
    rows = _rows(conn, f"SELECT {_cols('c', CALC_READ)} FROM icb_costings.calculations c "
                       "WHERE c.trailer_type_id = ANY(%s) AND c.deleted_at IS NULL AND NOT COALESCE(c.is_repair, false) "
                       "ORDER BY c.trailer_type_id, c.id", (list(BODIES),))
    return mark_latest([costing_from_row(r, bom_ids) for r in rows])


# ── the document, and its own gate ───────────────────────────────────────────
def gate(doc: dict) -> None:
    """Refuse the whole file if any row carries a key off its allow-list, or any text holds an '@' (G4)."""
    shapes = [("materials", doc["materials"], set(MATERIAL)), ("lines", doc["lines"], set(LINE) | set(LINE_EXTRA)),
              ("references", doc["references"], {"table", "column", "target", "how", "counts"}),
              ("drafts", doc["drafts"], {"trailer_type_id", "updated_at", "chars", "sha256", "draft"}),
              ("draft", [d["draft"] for d in doc["drafts"]], set(DRAFT_TOP) | {"other_keys"}),
              ("draft node", [n for d in doc["drafts"] for n in d["draft"]["nodes"].values()], set(DRAFT_NODE)),
              ("material price", doc["history"]["material_prices"], set(PRICE_HISTORY)),
              ("own price", doc["history"]["own_prices"], set(OVERRIDE_HISTORY)),
              ("costings", doc["costings"], set(COSTING)),
              ("costing line", [i for c in doc["costings"] for i in c["lines"]], set(ITEM))]
    for what, rows, allowed in shapes:
        extra = sorted({k for r in rows for k in r} - allowed)
        if extra:
            raise SystemExit(f"GATE: {what} carries key(s) {extra} that are not on the allow-list: nothing written")
    if "@" in json.dumps({k: v for k, v in doc.items() if k != "about"}, default=str):
        raise SystemExit("GATE: some text holds an '@' (an e-mail address?): nothing written")


def build(conn) -> dict:
    ro = conn.execute("show transaction_read_only").fetchone()[0]
    if ro != "on":
        raise SystemExit("the session is not read-only")
    read_bodies(conn)
    materials = read_materials(conn)
    mids = [m["id"] for m in materials]
    lines = read_lines(conn, mids)
    ours = [ln["id"] for ln in lines if ln["trailer_type_id"] in BODIES and ln["material_id"] in set(mids)]
    doc = {"about": "RT15 discovery: plywood on prod, read only. Quote numbers only (G4).",
           "database": conn.execute("select current_database()").fetchone()[0],
           "read_at": datetime.now().astimezone().isoformat(timespec="seconds"),
           "materials": materials, "lines": lines, "references": read_references(conn, mids, ours),
           "drafts": read_drafts(conn), "history": read_history(conn, mids, ours),
           "costings": read_costings(conn, set(ours))}
    gate(doc)
    return doc


_BOARD = re.compile(r"ply|finn|birch|pheno|shatter", re.I)


def render(doc: dict) -> list[str]:
    """What Michael's window shows: the 14 bodies' priced plywood lines and the counts. No quote number is printed."""
    mats = {m["id"]: m for m in doc["materials"]}
    board = {m["id"] for m in doc["materials"] if _BOARD.search(m["name"] or "") and "kick" not in (m["name"] or "").lower()}
    out = [f"plywood and kick-plate materials in the whole catalogue: {len(doc['materials'])}"]
    ours = [ln for ln in doc["lines"] if ln["trailer_type_id"] in BODIES and ln["material_id"] in board
            and not ln["is_body_option"]]
    for tid, name in BODIES.items():
        out.append(f"  {name}")
        for ln in [x for x in ours if x["trailer_type_id"] == tid]:
            price = ln["unit_price_override"] if ln["unit_price_override"] is not None else mats[ln["material_id"]]["price_per_unit"]
            own = " (own price)" if ln["unit_price_override"] is not None else ""
            basis = "per sheet" if re.search(r"/\s*2\.9\d", ln["formula_expression"] or "") else "per m2"
            zero = "  [always 0]" if re.search(r"\*\s*0\s*$|^\s*0\s*$", ln["formula_expression"] or "") else ""
            out.append(f"    {str(ln['bom_section']):<8} {mats[ln['material_id']]['name']:<24} R{price:>9.2f} {basis}{own}"
                       f"  line {ln['id']}{'  [radio choice]' if ln['bom_conditions'] else ''}{zero}")
    live = doc["costings"]
    out.append("live costings on the 14 bodies (newest REV of each quote number; the numbers are in the file, not here):")
    for tid, name in BODIES.items():
        c = [x for x in live if x["trailer_type_id"] == tid and x["latest"]]
        by: dict = {}
        for x in c:
            by[x["status"]] = by.get(x["status"], 0) + 1
        out.append(f"  {name:<26} {len(c):>3}  {', '.join(f'{k} {v}' for k, v in sorted(by.items()))}")
    elsewhere = {ln["trailer_type_id"] for ln in doc["lines"]} - set(BODIES)
    out.append(f"SUMMARY: {len(doc['materials'])} materials; {len(ours)} plywood lines on the {len(BODIES)} bodies; "
               f"{len(elsewhere)} other bodies use these materials; {len(doc['drafts'])} drafts; "
               f"{len(doc['history']['material_prices']) + len(doc['history']['own_prices'])} price changes since {SINCE}; "
               f"{len([x for x in live if x['latest']])} live costings")
    return out


def main(argv: list[str]) -> int:
    import psycopg
    if len(argv) != 2:
        raise SystemExit("usage: rt15_plywood.py <out.json>")
    url = os.environ.get("RT15_DB_URL")
    if not url:
        raise SystemExit("RT15_DB_URL is not set")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    with psycopg.connect(url, options="-c default_transaction_read_only=on") as conn:
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")      # every read below = one instant
        doc = build(conn)
        conn.rollback()
    with open(argv[1], "x", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, default=str)
    print("\n".join(render(doc)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
