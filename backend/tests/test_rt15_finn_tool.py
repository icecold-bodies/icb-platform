"""RT15 (the FINN plywood changeover) — what the correction tool learned, through its real CLI (main()), and the manifest.

On icb_test, marker rows only: create / re-use / retire a material, re-point a line, remove a line, edit a draft by the
hash of its whole payload, hold what is not changed. One transaction, second run finds nothing, the revert is byte-exact,
and any value that is not where the manifest says (each control below) writes NOTHING.

Then the committed files: the manifest is what the generator makes from the committed prod read and Burt's answers, byte
for byte; no price falls without his word; each body opens on exactly one floor board.
"""
import importlib.util
import json
import sys
from pathlib import Path

import pytest
import sqlalchemy as sa
import yaml

_BACKEND = Path(__file__).resolve().parent.parent
_REPO = _BACKEND.parent
DOCS = _REPO / "docs" / "audit" / "rt15_2026-12"


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


PC = _load("audit_pricing_corrections", _BACKEND / "tools" / "audit_pricing_corrections.py")
MARK = "PCF-TEST RT15"


def _q(sql, **p):
    from app.database import engine
    with engine.begin() as c:
        r = c.execute(sa.text(sql), p)
        return r.mappings().all() if r.returns_rows else r.rowcount


def _draft(flag1=1, flag2=0) -> str:
    f = lambda i, v, p: {"id": i, "type": "flag", "label": i, "parentId": p, "childIds": [], "flagValue": v}  # noqa: E731
    return json.dumps({"rootIds": ["floor"], "itemRules": {"7": [], "9": [{"option": "n3", "equals": "Y"}]}, "nodes": {
        "floor": {"id": "floor", "type": "folder", "label": "FLOOR é", "parentId": None, "childIds": ["n1", "n2", "n3"]},
        "n1": f("n1", flag1, "floor"), "n2": f("n2", flag2, "floor"), "n3": f("n3", 0, "floor")}})


def _draft_after() -> str:
    d = json.loads(_draft(0, 1))
    del d["nodes"]["n3"], d["itemRules"]["9"]
    d["nodes"]["floor"]["childIds"].remove("n3")
    return json.dumps(d)


def _purge():
    _q("DELETE FROM bom_override_history WHERE trailer_type_name LIKE :m", m=MARK + "%")
    _q("DELETE FROM bill_of_materials WHERE trailer_type_id IN (SELECT id FROM trailer_types WHERE name LIKE :m)", m=MARK + "%")
    _q("DELETE FROM configurator_drafts WHERE trailer_type_id IN (SELECT id FROM trailer_types WHERE name LIKE :m)", m=MARK + "%")
    _q("DELETE FROM price_history WHERE material_id IN (SELECT id FROM materials WHERE name LIKE :m)", m=MARK + "%")
    _q("DELETE FROM materials WHERE name LIKE :m", m=MARK + "%")
    _q("DELETE FROM trailer_types WHERE name LIKE :m", m=MARK + "%")
    _q("DELETE FROM material_categories WHERE name LIKE :m", m=MARK + "%")


@pytest.fixture
def world():
    from app.database import (BillOfMaterial, ConfiguratorDraft, Material, MaterialCategory, SessionLocal, TrailerType)
    _purge()
    with SessionLocal() as db:
        cat = MaterialCategory(name=f"{MARK} PLY")
        t, other = TrailerType(name=f"{MARK} BODY"), TrailerType(name=f"{MARK} OTHER")
        db.add_all([cat, t, other])
        db.flush()
        mat = lambda n, p, u: Material(name=f"{MARK} {n}", price_per_unit=p, unit_of_measure=u, category_id=cat.id)  # noqa: E731
        pf, old, left = mat("12MM PF", 267.7852348993289, "m²"), mat("18 MM FINN", 375.83892617449663, "each"), mat("KICK", 12.5, "each")
        db.add_all([pf, old, left])
        db.flush()
        line = lambda m, f, s, tt=t, **k: BillOfMaterial(trailer_type_id=tt.id, material_id=m.id, bom_section="FLOOR",  # noqa: E731
                                                        formula_expression=f, sort_order=s, **k)
        floor, side, kick = line(pf, "(length*width)/2.98", 1), line(old, "length*height", 2), line(left, "1", 3)
        held = line(pf, "length", 4, tt=other)
        db.add_all([floor, side, kick, held])
        db.add(ConfiguratorDraft(trailer_type_id=t.id, payload=_draft()))
        db.commit()
        ids = {"t": t.id, "other": other.id, "cat": cat.id, "pf": pf.id, "old": old.id, "left": left.id,
               "floor": floor.id, "side": side.id, "kick": kick.id, "held": held.id}
    yield ids
    _purge()


def _doc(w) -> dict:
    head = {"finding": "F", "body_id": w["t"], "body": f"{MARK} BODY", "section": "FLOOR"}
    old = {"name": f"{MARK} 18 MM FINN", "unit_of_measure": "each", "price_per_unit": 375.83892617449663, "is_active": True}
    return {
        "note": "RT15 tool test",
        "materials": [
            {"finding": "M", "action": "create", "used_by": [w["floor"]],
             "new": {"name": f"{MARK} 12MM FINN", "unit_of_measure": "m²", "price_per_unit": 306.17, "category_id": w["cat"]}},
            {"finding": "M", "action": "update", "material_id": w["old"], "used_by": [w["side"]], "current": old,
             "new": {"name": f"{MARK} 18MM FINN", "unit_of_measure": "m²", "price_per_unit": 402.61}},
            {"finding": "N", "action": "retire", "material_id": w["left"], "current": {
                "name": f"{MARK} KICK", "price_per_unit": 12.5, "is_active": True}}],
        "changes": [
            {**head, "bom_id": w["floor"], "line": f"{MARK} 12MM PF", "field": "material_id",
             "current": {"id": w["pf"], "name": f"{MARK} 12MM PF"}, "new": {"id": None, "name": f"{MARK} 12MM FINN"}},
            {**head, "bom_id": w["floor"], "line": f"{MARK} 12MM PF", "field": "formula_expression",
             "current": "(length*width)/2.98", "new": "length*width"}],
        "remove": [{**head, "bom_id": w["kick"], "line": f"{MARK} KICK", "current": {
            "material_id": w["left"], "formula_expression": "1", "unit_price_override": None, "is_body_option": False}}],
        "draft_edits": [{"finding": "R", "body_id": w["t"], "body": f"{MARK} BODY", "current_sha256": PC._sha(_draft()),
                         "new_sha256": PC._sha(_draft_after()), "remove_nodes": ["n3"], "remove_rules": ["9"],
                         "flag_values": {"n1": [1, 0], "n2": [0, 1]}}],
        "unchanged": [{"bom_id": w["floor"], "values": {"unit_price_override": None}},
                      {"bom_id": w["side"], "values": {"material_id": w["old"], "unit_price_override": None}},
                      {"material_id": w["pf"], "values": {"price_per_unit": 267.7852348993289}}]}


def _write(tmp_path, doc) -> str:
    p = tmp_path / "manifest.yaml"
    p.write_text(yaml.safe_dump(doc, allow_unicode=True, sort_keys=False), encoding="utf-8")
    return str(p)


def _state(w) -> str:
    """Every marker row of every table the tool writes, as Postgres prints it."""
    out = []
    for t, where in (("materials", "name LIKE :m"), ("bill_of_materials", "trailer_type_id = ANY(:t)"),
                     ("configurator_drafts", "trailer_type_id = ANY(:t)"),
                     ("price_history", "material_id IN (SELECT id FROM materials WHERE name LIKE :m)"),
                     ("bom_override_history", "trailer_type_id = ANY(:t)")):
        p = {"m": MARK + "%"} if ":m" in where else {"t": [w["t"], w["other"]]}
        out += [f"{t}: {r['x']}" for r in _q(f"SELECT x::text AS x FROM {t} x WHERE {where} ORDER BY id", **p)]
    return "\n".join(out)


def _run(*argv) -> int:
    return PC.main(["--target", "test", *argv])


def _journal(tmp_path) -> str:
    return str(sorted(tmp_path.glob("pricing_corrections_journal_*.json"))[-1])


def test_apply_once_then_nothing_left_then_a_byte_exact_revert(world, tmp_path, capsys):
    w, mf, before = world, _write(tmp_path, _doc(world)), _state(world)
    assert _run("--manifest", mf) == 0
    out = capsys.readouterr().out
    for line in ("2 to apply, 0 already applied.", "materials: 3 to apply, 0 already applied.",
                 "removed lines: 1 to apply, 0 already applied.", "draft edits: 1 to apply, 0 already applied."):
        assert f"\n{line}\n" in out, line
    assert "DRY RUN" in out and _state(w) == before                               # a dry-run writes nothing

    assert _run("--manifest", mf, "--apply", "--out-dir", str(tmp_path)) == 0
    assert "APPLIED 4 changes on 1 lines (0 bom_override_history rows, 1 draft(s), 3 material(s), 1 line(s) removed)" in capsys.readouterr().out
    new = _q("SELECT * FROM materials WHERE name = :n", n=f"{MARK} 12MM FINN")
    assert len(new) == 1 and new[0]["is_active"] and (new[0]["unit_of_measure"], float(new[0]["price_per_unit"])) == ("m²", 306.17)
    floor = _q("SELECT * FROM bill_of_materials WHERE id = :i", i=w["floor"])[0]
    assert (floor["material_id"], floor["formula_expression"], floor["unit_price_override"]) == (new[0]["id"], "length*width", None)
    old = _q("SELECT * FROM materials WHERE id = :i", i=w["old"])[0]
    assert (old["name"], old["unit_of_measure"], float(old["price_per_unit"])) == (f"{MARK} 18MM FINN", "m²", 402.61)
    assert _q("SELECT is_active FROM materials WHERE id = :i", i=w["left"])[0]["is_active"] is False
    assert _q("SELECT id FROM bill_of_materials WHERE id = :i", i=w["kick"]) == []
    assert _q("SELECT payload FROM configurator_drafts WHERE trailer_type_id = :t", t=w["t"])[0]["payload"] == _draft_after()
    hist = _q("SELECT * FROM price_history WHERE material_id = :i", i=w["old"])
    assert [(h["old_price"], h["new_price"], h["changed_by"]) for h in hist] == [(375.83892617449663, 402.61, "audit_pricing_corrections")]
    held = _q("SELECT material_id FROM bill_of_materials WHERE id = :i", i=w["held"])[0]
    assert held["material_id"] == w["pf"]                                         # another body's line stays where it was

    assert _run("--manifest", mf) == 0
    out = capsys.readouterr().out
    assert "\n0 to apply, 2 already applied.\n" in out and "nothing to apply." in out
    applied = _state(w)
    assert _run("--manifest", mf, "--apply", "--out-dir", str(tmp_path)) == 0     # a second apply writes nothing either
    assert _state(w) == applied and len(list(tmp_path.glob("*_journal_*"))) == 1

    assert _run("--revert", _journal(tmp_path), "--out-dir", str(tmp_path)) == 0
    assert "3 material(s) and 1 removed line(s) put back" in capsys.readouterr().out
    assert _state(w) == before


DRIFT = {
    "a price moved by a tenth of a cent": "UPDATE materials SET price_per_unit = 375.84 WHERE id = :old",
    "a record renamed": "UPDATE materials SET name = name || '.' WHERE id = :old",
    "a record already retired by hand at another price": "UPDATE materials SET is_active = false, price_per_unit = 1 WHERE id = :left",
    "a line's formula changed": "UPDATE bill_of_materials SET formula_expression = 'length*width/3' WHERE id = :floor",
    "a line given its own price": "UPDATE bill_of_materials SET unit_price_override = 300 WHERE id = :floor",
    "a line on another record": "UPDATE bill_of_materials SET material_id = :left WHERE id = :floor",
    "a price the manifest only relies on": "UPDATE materials SET price_per_unit = 267.79 WHERE id = :pf",
    "the line to remove was edited": "UPDATE bill_of_materials SET formula_expression = '2' WHERE id = :kick",
    "a stranger's line on the re-priced record": "UPDATE bill_of_materials SET material_id = :old WHERE id = :held",
    "a stranger's line on the retired record": "UPDATE bill_of_materials SET material_id = :left WHERE id = :held",
    "the name to create is taken": "INSERT INTO materials (name, price_per_unit, is_active) VALUES ('" + MARK + " 12mm finn ', 1, true)",
    "the draft saved again": "UPDATE configurator_drafts SET payload = replace(payload, '\"n2\", \"parentId\"', '\"n 2\", \"parentId\"') WHERE trailer_type_id = :t",
    "the draft gone": "DELETE FROM configurator_drafts WHERE trailer_type_id = :t",
}


@pytest.mark.parametrize("what", DRIFT)
def test_anything_that_moved_stops_the_whole_apply(world, tmp_path, capsys, what):
    w, sql = world, DRIFT[what]
    assert _q(sql, **{k: v for k, v in w.items() if f":{k}" in sql}) == 1
    if what == "the draft saved again":
        assert _q("SELECT payload FROM configurator_drafts WHERE trailer_type_id = :t", t=w["t"])[0]["payload"] != _draft()
    before = _state(w)
    assert _run("--manifest", _write(tmp_path, _doc(w)), "--apply", "--out-dir", str(tmp_path)) == 2
    out = capsys.readouterr().out
    assert "ABORT" in out and "Nothing written" in out
    if what == "the draft saved again":                                           # its own guard, not the edit's end hash
        assert "GUARD — the draft was saved since the manifest was made" in out
    assert _state(w) == before and not list(tmp_path.glob("*_journal_*"))


def test_a_wrong_current_value_in_the_manifest_stops_the_whole_apply(world, tmp_path, capsys):
    doc, before = _doc(world), _state(world)
    doc["materials"][1]["current"]["price_per_unit"] = 375.84                     # the record holds 375.83892617449663
    assert _run("--manifest", _write(tmp_path, doc), "--apply", "--out-dir", str(tmp_path)) == 2
    assert "GUARD — price_per_unit is 375.83892617449663, not 375.84" in capsys.readouterr().out
    assert _state(world) == before


def test_a_draft_edit_that_does_not_end_at_its_hash_is_refused_in_the_dry_run(world, tmp_path, capsys):
    doc = _doc(world)
    doc["draft_edits"][0]["new_sha256"] = PC._sha("something else")
    assert _run("--manifest", _write(tmp_path, doc)) == 2
    assert "the edited draft hashes to" in capsys.readouterr().out
    doc["draft_edits"][0]["remove_nodes"] = ["floor"]
    assert _run("--manifest", _write(tmp_path, doc)) == 2
    assert "node floor is not a single childless flag" in capsys.readouterr().out


def test_an_apply_that_does_not_end_where_the_manifest_says_is_rolled_back(world, tmp_path, capsys, monkeypatch):
    """The read-back inside the transaction: lose one write on purpose, and nothing at all is kept."""
    before, real = _state(world), PC._apply_materials

    def lossy(conn, plan, journal, batch):
        plan.mat_todo = [m for m in plan.mat_todo if m.action != "retire"]
        return real(conn, plan, journal, batch)
    monkeypatch.setattr(PC, "_apply_materials", lossy)
    assert _run("--manifest", _write(tmp_path, _doc(world)), "--apply", "--out-dir", str(tmp_path)) == 2
    out = capsys.readouterr().out
    assert "rolled back, nothing written" in out and "still to apply after the apply" in out
    assert _state(world) == before and not list(tmp_path.glob("*_journal_*"))


AFTER = {
    "a price set since": ("UPDATE materials SET price_per_unit = 410 WHERE id = :old", "price_per_unit moved since the apply"),
    "the draft saved since": ("UPDATE configurator_drafts SET payload = payload || ' ' WHERE trailer_type_id = :t",
                              "changed since the apply"),
    "a new line on the created record": (
        "UPDATE bill_of_materials SET material_id = (SELECT id FROM materials WHERE name = '" + MARK + " 12MM FINN') WHERE id = :held",
        "use it since the apply"),
    "the line edited since": ("UPDATE bill_of_materials SET formula_expression = 'length' WHERE id = :floor", "moved since the apply")}


@pytest.mark.parametrize("what", AFTER)
def test_the_revert_refuses_when_something_moved_since(world, tmp_path, capsys, what):
    w = world
    assert _run("--manifest", _write(tmp_path, _doc(w)), "--apply", "--out-dir", str(tmp_path)) == 0
    sql, reason = AFTER[what]
    assert _q(sql, **{k: v for k, v in w.items() if f":{k}" in sql}) == 1
    capsys.readouterr()
    moved = _state(w)
    assert _run("--revert", _journal(tmp_path), "--out-dir", str(tmp_path)) == 2
    out = capsys.readouterr().out
    assert "REVERT ABORTED" in out and reason in out
    assert _state(w) == moved


def test_nobody_can_save_between_the_guards_and_the_write(world, tmp_path, capsys):
    """While the apply holds its lock others read but cannot write; and it waits for a save in progress, or gives up."""
    from sqlalchemy.exc import OperationalError
    from app.database import engine
    with engine.connect() as a, engine.connect() as b:
        PC.hold_writers(a)
        b.execute(sa.text("SET LOCAL lock_timeout = '300ms'"))
        assert b.execute(sa.text("SELECT count(*) FROM materials")).scalar() >= 3
        with pytest.raises(OperationalError):
            b.execute(sa.text("UPDATE materials SET price_per_unit = 1 WHERE id = :i"), {"i": world["old"]})
        b.rollback()
        a.rollback()
    real, plan = sa.text, PC.build_plan

    def impatient(conn, *a):
        conn.execute(real("SET LOCAL lock_timeout = '3s'"))                       # no lock -> an error here, never a hang
        return plan(conn, *a)
    with engine.connect() as b:
        b.execute(real("UPDATE materials SET price_per_unit = 1 WHERE id = :i"), {"i": world["old"]})        # not committed
        mp = pytest.MonkeyPatch()
        mp.setattr(PC, "build_plan", impatient)
        mp.setattr(sa, "text", lambda s, *x, **k: real(s.replace("'10s'", "'300ms'"), *x, **k))
        try:
            assert _run("--manifest", _write(tmp_path, _doc(world)), "--apply", "--out-dir", str(tmp_path)) == 2
        finally:
            mp.undo()
            b.rollback()
    out = capsys.readouterr().out
    assert "someone else is saving" in out and "Nothing written" in out


BAD = {
    "an unknown list": lambda d: d.update(material=[]),
    "an unknown action": lambda d: d["materials"][0].update(action="delete"),
    "a create without a price": lambda d: d["materials"][0]["new"].pop("price_per_unit"),
    "an update of an unguarded value": lambda d: d["materials"][1]["current"].pop("unit_of_measure"),
    "an update that changes nothing": lambda d: d["materials"][1]["new"].update(unit_of_measure="each"),
    "a retire without its name": lambda d: d["materials"][2]["current"].pop("name"),
    "a material twice": lambda d: d["materials"].append(dict(d["materials"][2])),
    "a line both changed and removed": lambda d: d["remove"][0].update(bom_id=d["changes"][0]["bom_id"]),
    "a removal without its price guard": lambda d: d["remove"][0]["current"].pop("unit_price_override"),
    "the removal of a master option": lambda d: d["remove"][0]["current"].update(is_body_option=True),
    "a draft edit with no edit": lambda d: [d["draft_edits"][0].pop(k) for k in ("remove_nodes", "remove_rules", "flag_values")],
    "a flag from 1 to 1": lambda d: d["draft_edits"][0]["flag_values"].update(n1=[1, 1]),
    "an unchanged value that is changed": lambda d: d["unchanged"][0]["values"].update(formula_expression="(length*width)/2.98"),
    "a material_id that is not a pair": lambda d: d["changes"][0].update(new=5),
}


@pytest.mark.parametrize("what", BAD)
def test_a_malformed_manifest_is_refused(tmp_path, what):
    w = dict(t=1, other=2, cat=3, pf=4, old=5, left=6, floor=7, side=8, kick=9, held=10)
    good = _doc(w)
    path = _write(tmp_path, good)
    PC.load_manifest(Path(path)), PC.load_extras(Path(path))                      # the good one loads
    doc = json.loads(json.dumps(good))
    BAD[what](doc)
    path = _write(tmp_path, doc)
    with pytest.raises(SystemExit):
        PC.load_manifest(Path(path))
        PC.load_extras(Path(path))


# ── the committed files ──────────────────────────────────────────────────────
@pytest.fixture(scope="module")
def gen():
    here = str(_REPO / "ops" / "prod-rt15" / "changelist")
    sys.path.insert(0, here)
    try:
        yield _load("rt15_manifest", Path(here) / "manifest.py")
    finally:
        for p in (here, str(_BACKEND)):
            if p in sys.path:
                sys.path.remove(p)
        sys.path.insert(0, str(_BACKEND))
        sys.modules.pop("plan", None)


@pytest.fixture(scope="module")
def prod():
    return json.loads((DOCS / "prod_read_20261214.json").read_text(encoding="utf-8"))


def _text(p: Path) -> str:
    return p.read_text(encoding="utf-8").replace("\r\n", "\n")


def test_the_committed_manifest_is_what_the_generator_makes(gen, prod):
    answers = yaml.safe_load(_text(DOCS / "answers.yaml"))
    assert gen.render(prod, answers) == _text(DOCS / "manifest_finn.yaml")


def test_the_committed_manifest_loads_and_counts(gen):
    p = DOCS / "manifest_finn.yaml"
    changes, _sha = PC.load_manifest(p)
    x = PC.load_extras(p)
    assert {m.action: sum(1 for y in x.materials if y.action == m.action) for m in x.materials} == {"create": 1, "update": 4, "retire": 17}
    assert [m.name for m in x.materials if m.action == "create"] == ["4MM FINN PLYWOOD"]
    assert len({c.bom_id for c in changes} | {r.bom_id for r in x.removals} | {i for k, i, _v in x.unchanged if k == "bom"}) == 24
    assert {r.bom_id for r in x.removals} == {10065, 10601, 10869, 11203, 11207}
    assert {e.body_id for e in x.draft_edits} == {12, 17}
    assert not any(c.body_id == 15 or "RHINO" in c.body.upper() for c in changes)


def test_the_committed_read_holds_no_quote_and_no_name(prod):
    assert set(prod) == {"about", "database", "read_at", "materials", "lines", "references", "drafts"}
    assert "customer" not in json.dumps(prod["about"]).lower().replace("no customer", "")


FREE = {"q1_correct_2_3m_floors": True, "q2_explosive_floor_down": True, "q3_explosive_doors_down": True,
        "q4_remove_meat_pf_floor": True, "q5_manni_rigids_cb_mm": 21}


def _falls(plan) -> dict:
    return {r["bom_id"]: r["kind"] for r in plan["changes"] if r["new"] and r["new"]["price"] < r["now"]["per_m2"] - 0.005}


def test_no_price_falls_without_burts_word(gen, prod):
    from plan import build
    sides = {5902: "meat sides", 6210: "meat sides"}
    for answers in ({}, {k: False for k in list(FREE)[:4]}, None):
        assert _falls(build(prod, answers)) == sides, answers
    q2 = build(prod, {"q2_explosive_floor_down": True})
    assert _falls(q2) == {**sides, 5249: "floor"}
    q3 = build(prod, {"q3_explosive_doors_down": True})
    assert _falls(q3) == {**sides, 6373: "explosive rear doors", 3976: "explosive rear doors"}


def test_unanswered_questions_hold_todays_price_to_the_last_digit(gen, prod):
    from plan import build
    held = {r["bom_id"]: r for r in build(prod, {})["changes"] if r["bom_id"] in (3638, 3761, 5249)}
    for r in held.values():
        assert r["new"]["own_price"] == r["now"]["per_m2"] and "FINN" in r["new"]["material"]
    assert {r["new"]["own_price"] for r in held.values()} == {223.15, 112.75167785234899, 358.4}


def test_every_yes_gives_burts_numbers(gen, prod):
    m = gen.manifest(prod, FREE)
    plan = m["plan"]
    by = {r["bom_id"]: r for r in plan["changes"]}
    assert (by[3638]["new"]["price"], by[3761]["new"]["price"], by[5249]["new"]["price"]) == (296.29, 296.29, 306.17)
    assert {round(by[i]["new"]["price"], 2) for i in (6373, 3976)} == {68.79}
    assert by[5923]["new"] is None and by[6231]["new"] is None                    # the two PF floor choices
    assert by[298]["body_id"] == 3 and by[298]["new"]["material"] == "21MM FINN PLYWOOD"
    assert len(plan["changes"]) == 27 and {d["body_id"] for d in m["draft_edits"]} == {12, 17, 36}


def test_each_body_opens_on_one_floor_board_after_the_draft_edits(gen, prod):
    """The edited drafts, read the way the costing page reads them: one plywood floor line on, the one on the list."""
    from plan import Draft, build
    for answers in ({}, FREE):
        m = gen.manifest(prod, answers)
        edits = {d["body_id"]: d for d in m["draft_edits"]}
        for body in (12, 17, 36):
            doc = gen.stored_draft(prod, body)
            if body in edits:
                e = edits[body]
                doc = gen._edited(doc, PC.DraftEdit("", body, "", "", "", tuple(e.get("remove_nodes", ())),
                                                    tuple(e.get("remove_rules", ())),
                                                    tuple((k, a, b) for k, (a, b) in e.get("flag_values", {}).items())))
                assert PC._sha(doc) == e["new_sha256"]
            d = Draft(json.loads(doc))
            floors = [r for r in m["plan"]["changes"] if r["body_id"] == body and r["section"] == "FLOOR" and r["new"]]
            on = [r["new"]["material"] for r in floors if d.opens_on(r["new"].get("conditions", r["now"]["conditions"]))]
            assert on == [{12: "21MM FINN PLYWOOD", 17: "18MM FINN PLYWOOD", 36: "12MM FINN PLYWOOD"}[body]], (body, answers)


def test_an_answer_that_is_not_one_is_refused(gen, prod):
    from plan import build
    for bad in ({"q5_manni_rigids_cb_mm": 15}, {"q5_manni_rigids_cb_mm": True}, {"q1_correct_2_3m_floors": "yes"}, {"q6": True}):
        with pytest.raises(SystemExit):
            build(prod, bad)
