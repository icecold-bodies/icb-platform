"""RT15 §3.0 — the read-only prod read for the FINN plywood change list (ops/prod-rt15).

  1. the allow-lists and the finished file's own gate (G4), each with a negative control: a personal column, an extra
     key, an e-mail address; a customer name, a note and a free-hand text that sit in the saved copy never come through;
  2. the real reads against the test database (marker rows RT15T*, created and removed here) in a read-only session: a
     material's users on EVERY body, who else refers to it, the live costings and which REV is the latest; a session
     that is not read-only is refused;
  3. the snapshot step runs the deployed exporter in a read-only session, and refuses one that is not;
  4. the laptop line: ASCII, files run by path, fixed names; nothing written after the hand-over; the runbook's block.
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

from test_ops_rt9 import BLOCK, inline_script_calls
from test_ops_rt10 import ps_case_collisions

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / "ops" / "prod-rt15"
RUNBOOK = ROOT / "docs" / "runbooks" / "prod-read-rt15.md"
STAGE = r"C:\Users\micge\Documents\icb-rt15-stage\discovery"
RO = "-c default_transaction_read_only=on"


def _load():
    spec = importlib.util.spec_from_file_location("rt15_plywood", KIT / "rt15_plywood.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


pw = _load()


def _dsn() -> str:
    from app.config import settings
    return settings.DATABASE_URL.replace("postgresql+psycopg://", "postgresql://")


# ── 1. the allow-lists and the gate ──────────────────────────────────────────
def test_the_allowlists_carry_no_personal_key():
    pw.assert_allowlist_clean(pw.MATERIAL, pw.LINE, pw.COSTING, pw.ITEM, pw.DRAFT_NODE, pw.CALC_READ)


@pytest.mark.parametrize("bad", ["customer_id", "contact_name", "user_id", "supplier", "updated_by", "changed_by",
                                 "deleted_by", "notes", "end_user_company"])
def test_negative_control_a_personal_key_is_refused(bad):
    with pytest.raises(RuntimeError, match="personal-looking"):
        pw.assert_allowlist_clean(pw.COSTING + (bad,))


def _calc(**over):
    r = {"id": 1, "quote_number": "RT15T-1", "trailer_type_id": 19, "status": "pending", "created_at": "2026-11-20 09:00:00",
         "approved_at": None, "dimensions_json": json.dumps({"length": 2.3, "width": "CANARY-W", "customer": "CANARY-D"}),
         "result_json": json.dumps({
             "version": 2, "grand_total": 10.0, "selling_price": 15.0, "customer_name": "CANARY-N",
             "items": [{"bom_id": 5, "category": "FLOOR", "material": "9MM PF PLYWOOD", "quantity": 2.0, "unit_price": 3.0,
                        "line_cost": 6.0, "notes": "CANARY-NOTE"},
                       {"bom_id": -3, "free_hand": True, "material": "plywood for CANARY-FREE"},
                       {"bom_id": -4, "material": "plywood CANARY-NEG"}, {"material": "plywood CANARY-NOID"},
                       {"bom_id": 6, "category": "FLOOR", "material": "GLUE LINE"}]})}
    return {**r, **over}


def test_a_costing_carries_its_plywood_lines_and_nothing_a_person_typed():
    c = pw.costing_from_row(_calc(), {5})
    assert "CANARY" not in json.dumps(c)
    assert (c["quote_number"], c["rev"], c["length"], c["width"], c["cost_total"]) == ("RT15T-1", 1, 2.3, None, 10.0)
    assert [(ln["bom_id"], ln["line_cost"]) for ln in c["lines"]] == [(5, 6.0)]
    assert pw.costing_from_row(_calc(result_json="{broken"), {5})["lines"] == []


def test_the_latest_rev_of_a_quote_number_is_marked_and_a_tie_goes_to_the_newer_row():
    def c(i, q, rev, created):
        return {"quote_number": q, "rev": rev, "_id": i, "_created": created}
    got = pw.mark_latest([c(1, "A", 0, "2026-11-01"), c(2, "A", 1, "2026-11-02"), c(3, "B", 1, "2026-11-01"),
                          c(4, "B", 1, "2026-11-03"), c(5, None, 0, "2026-11-01")])
    assert [x["latest"] for x in got] == [False, True, False, True, True]


def _doc(**over):
    return {"materials": [], "lines": [], "references": [], "drafts": [], "costings": [],
            "history": {"material_prices": [], "own_prices": []}, **over}


def test_the_gate_passes_a_clean_file_and_refuses_an_extra_key_or_an_email_address():
    pw.gate(_doc(materials=[{"id": 1, "name": "9MM PF PLYWOOD"}]))
    with pytest.raises(SystemExit, match=r"GATE: materials carries key\(s\) \['supplier'\]"):
        pw.gate(_doc(materials=[{"id": 1, "supplier": "x"}]))
    with pytest.raises(SystemExit, match="GATE: some text holds an '@'"):
        pw.gate(_doc(materials=[{"id": 1, "name": "PLYWOOD someone@example.com"}]))


def test_an_unknown_draft_key_is_named_but_its_value_is_not_carried():
    d = pw.clean_draft(json.dumps({"nextId": 2, "rootIds": ["1"], "mood": "CANARY", "itemRules": {
        "5": {"mode": "include", "conditions": [{"option": "12MM", "equals": "Y", "option_id": 9, "x": "CANARY"}]}},
        "nodes": {"1": {"id": "1", "type": "flag", "label": "12MM", "secret": "CANARY"}}}))
    assert "CANARY" not in json.dumps(d) and d["other_keys"] == ["mood", "node.secret"]
    assert d["itemRules"]["5"]["conditions"] == [{"option": "12MM", "equals": "Y", "option_id": 9}]


# ── 2. the real reads ────────────────────────────────────────────────────────
@pytest.fixture()
def marked(monkeypatch):
    """Two bodies (one ours, one not) sharing a plywood material; a repair template line using it; three costings."""
    import psycopg
    with psycopg.connect(_dsn()) as conn:
        c = conn.cursor()

        def one(sql, *a):
            return c.execute(sql, a).fetchone()[0]
        ours = one("INSERT INTO icb_costings.trailer_types (name, is_active, configurator_v2) VALUES ('RT15T BODY', true, true) RETURNING id")
        other = one("INSERT INTO icb_costings.trailer_types (name, is_active, configurator_v2) VALUES ('RT15T OTHER', true, true) RETURNING id")
        mat = one("INSERT INTO icb_costings.materials (name, unit_of_measure, price_per_unit, is_active) "
                  "VALUES ('RT15T 9MM PF PLYWWOD', 'metre', 112.75, true) RETURNING id")
        lines = [one("INSERT INTO icb_costings.bill_of_materials (trailer_type_id, material_id, formula_expression, "
                     "bom_section, selection_mode) VALUES (%s, %s, %s, 'FLOOR', 'always') RETURNING id", t, mat, f)
                 for t, f in ((ours, "(length*width)/2.98"), (other, "length*width"))]
        tpl = one("INSERT INTO icb_costings.repair_templates (name) VALUES ('RT15T TEMPLATE') RETURNING id")
        c.execute("INSERT INTO icb_costings.repair_template_lines (template_id, kind, material_id, description, sort_order) "
                  "VALUES (%s, 'stock', %s, 'x', 1)", (tpl, mat))
        item = {"bom_id": lines[0], "category": "FLOOR", "material": "RT15T 9MM PF PLYWWOD", "quantity": 1.5,
                "unit_price": 112.75, "line_cost": 169.13}
        for q, ver, repair, deleted in (("RT15T-1", 1, False, None), ("RT15T-1", 2, False, None),
                                        ("RT15T-2", 1, True, None), ("RT15T-3", 1, False, "2026-11-20")):
            c.execute("INSERT INTO icb_costings.calculations (quote_number, trailer_type_id, status, is_repair, deleted_at,"
                      " created_at, decline_reason, result_json) VALUES (%s, %s, 'pending', %s, %s, now(), 'CANARY', %s)",
                      (q, ours, repair, deleted, json.dumps({"version": ver, "customer_name": "CANARY", "items": [item]})))
        conn.commit()
    monkeypatch.setattr(pw, "BODIES", {ours: "RT15T BODY"})
    yield {"ours": ours, "other": other, "mat": mat, "lines": lines}
    with psycopg.connect(_dsn()) as conn:
        conn.execute("DELETE FROM icb_costings.calculations WHERE quote_number LIKE 'RT15T%'")
        conn.execute("DELETE FROM icb_costings.repair_templates WHERE id = %s", (tpl,))
        conn.execute("DELETE FROM icb_costings.bill_of_materials WHERE id = ANY(%s)", (lines,))
        conn.execute("DELETE FROM icb_costings.materials WHERE id = %s", (mat,))
        conn.execute("DELETE FROM icb_costings.trailer_types WHERE id = ANY(%s)", ([ours, other],))
        conn.commit()


def test_the_real_reads_find_every_user_of_a_material_and_only_the_live_costings(marked):
    import psycopg
    with psycopg.connect(_dsn(), options=RO) as conn:
        doc = pw.build(conn)
        conn.rollback()
    mine = [ln for ln in doc["lines"] if ln["material_id"] == marked["mat"]]
    assert sorted(ln["trailer_type_id"] for ln in mine) == sorted([marked["ours"], marked["other"]])
    refs = {(r["table"], r["column"]): r for r in doc["references"]}
    tpl = refs[("icb_costings.repair_template_lines", "material_id")]
    assert tpl["counts"][str(marked["mat"])] == 1 and tpl["how"] == "foreign key"
    assert [(c["quote_number"], c["rev"], c["latest"], len(c["lines"])) for c in doc["costings"]] == [
        ("RT15T-1", 0, False, 1), ("RT15T-1", 1, True, 1)]           # the repair and the deleted one are not there
    assert "CANARY" not in json.dumps(doc, default=str)
    text = "\n".join(pw.render(doc))
    assert re.search(rf"FLOOR\s+RT15T 9MM PF PLYWWOD\s+R\s+112\.75 per sheet\s+line {marked['lines'][0]}", text)
    assert "RT15T-1" not in text and "1 live costings" in text


def test_negative_control_a_session_that_is_not_read_only_and_a_body_under_another_name_are_refused(marked, monkeypatch):
    import psycopg
    with psycopg.connect(_dsn()) as conn:
        with pytest.raises(SystemExit, match="not read-only"):
            pw.build(conn)
    monkeypatch.setattr(pw, "BODIES", {marked["ours"]: "ANOTHER NAME"})
    with psycopg.connect(_dsn(), options=RO) as conn:
        with pytest.raises(SystemExit, match="BODIES: "):
            pw.build(conn)


# ── 3. the snapshot step ─────────────────────────────────────────────────────
def _snapshot(out: Path, pgoptions: str):
    from app.config import settings
    env = {**os.environ, "DATABASE_URL": settings.DATABASE_URL, "SESSION_SECRET": "test", "PGOPTIONS": pgoptions,
           "PYTHONPATH": str(ROOT / "backend"), "PYTHONDONTWRITEBYTECODE": "1"}
    return subprocess.run([sys.executable, str(KIT / "rt15_snapshot.py"), str(out)], cwd=ROOT / "backend", env=env,
                          capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)


def test_the_snapshot_step_exports_in_a_read_only_session_and_refuses_one_that_is_not(tmp_path):
    r = _snapshot(tmp_path / "all.json", RO)
    assert r.returncode == 0, r.stdout + r.stderr
    doc = json.loads((tmp_path / "all.json").read_text(encoding="utf-8"))
    committed = json.loads((ROOT / "backend/tests/costing_audit/mes_snapshot/all.json").read_text(encoding="utf-8"))
    assert doc["trailer_ids"] == committed["trailer_ids"]              # the same 15 bodies as CI's snapshot
    r = _snapshot(tmp_path / "no.json", "")
    assert r.returncode == 1 and "not read-only" in r.stderr and not (tmp_path / "no.json").exists()


# ── 4. the laptop line, the VM helper, the runbook block ─────────────────────
def test_the_line_is_ascii_and_runs_files_by_path():
    raw = (KIT / "run_discovery.ps1").read_bytes()
    assert all(b < 0x80 for b in raw), "run_discovery.ps1 is not ASCII (Windows PowerShell 5.1 reads it as ANSI)"
    text = raw.decode("ascii")
    assert inline_script_calls(text) == []
    assert re.findall(r"'((?:sudo )?bash /tmp/[^']+)'", text) == [
        "bash /tmp/icb-rt15-vm.sh where", "bash /tmp/icb-rt15-vm.sh unpack",
        "sudo bash /tmp/icb-rt15-discovery/rt15_discovery.sh", "bash /tmp/icb-rt15-vm.sh readback"]
    assert text.count("192.168.0.251") == 1 and "& scp -q" not in text
    for p in (KIT / "run_discovery.ps1", KIT / "sim" / "ps51" / "run_block.ps1"):
        assert ps_case_collisions(p.read_text(encoding="ascii")) == [], p.name


def test_nothing_is_written_after_the_hand_over_and_the_helper_acts_on_fixed_names():
    sh = (KIT / "rt15_discovery.sh").read_text(encoding="utf-8")
    after = sh[sh.index("chown "):]
    assert not re.search(r'tee -a|>>|"\$BACK"\s*\.', after) and "set -e\n" not in sh
    assert 'rm -rf --one-file-system -- "$BASE" "$BASE.tar"' in sh and "BASE=/tmp/icb-rt15-discovery\n" in sh.replace("\r\n", "\n")
    vm = (KIT / "rt15_vm.sh").read_text(encoding="utf-8")
    names = re.search(r'NAMES="([^"]*)"', vm).group(1).replace("$REPORT", "/tmp/icb-rt15-discovery-report.txt").replace(
        "$BACK", "/tmp/icb-rt15-discovery-back.tar").split()
    assert names == ["/tmp/icb-rt15-discovery", "/tmp/icb-rt15-discovery.tar", "/tmp/icb-rt15-discovery-report.txt",
                     "/tmp/icb-rt15-discovery-back.tar"]
    for n in names[2:]:
        assert n in sh


def test_the_runbook_block_is_the_agreed_shape_and_names_the_stage_line():
    blocks = list(BLOCK.finditer(RUNBOOK.read_text(encoding="utf-8").replace("\r\n", "\n")))
    assert len(blocks) == 1
    b, line = blocks[0], (KIT / "run_discovery.ps1").read_text(encoding="ascii")
    assert b["cmd"] == f'powershell -NoProfile -ExecutionPolicy Bypass -File "{STAGE}\\run_discovery.ps1"'
    assert b["first"].startswith("######## RT15 prod read (read only)") and "######## RT15 prod read (read only)" in line
    assert b["ends"].startswith("######## DONE - read only. Result:") and "######## DONE - read only. Result:" in line
    assert "VM password" in b["asks"]
