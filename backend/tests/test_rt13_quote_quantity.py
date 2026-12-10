"""RT13 Phase 1 — "Edit quantity for this quote" (RT13_RULING_1B).

A sales user (role ``full``) sets a BOM line's quantity for ONE quote, as "Edit price for this quote" sets its price.
The typed number IS the quantity costed (no section multiplier, no waste added); a reason of 5+ characters is required
(client and server); the body template is never written. The quantity is saved with the costing, restored on Edit,
kept by the RT8 frozen edit and carried by "Update to today's prices"; the costing view marks the line.

Every behaviour test carries a negative control (F6): the same request without the quantity (or with the mechanism
switched off) shows the check would catch its absence.

House pattern: live test DB (the db-guard aborts on anything but *_test), marker rows (RT13Q), a real ``full`` user
and session rows, purge child-first by id at setup and teardown.
"""
from __future__ import annotations

import copy
import json
import re
import uuid
from pathlib import Path

import pytest

MARK = "RT13Q"
DIMS = {"length": 7.8, "width": 2.6, "height": 2.56, "floor_thickness": 0.1, "panel_thickness": 0.06,
        "insulation_thickness": 0.06, "num_axles": 3, "num_doors": 2}
PLY_PRICE = 86.58
REASON = "Customer supplies own floor ply - 8 sheets"
APP = Path(__file__).resolve().parents[1] / "app"
CALC_JS = APP / "static" / "js" / "calculator.js"
CALC_HTML = APP / "templates" / "calculator.html"


# ── 1. the engine: the typed number is the quantity costed ───────────────────
def _item(**over) -> dict:
    it = {"bom_id": 7, "material_name": "PLY", "category_name": "ROOF", "bom_section_id": None,
          "section_is_optional": False, "formula_expression": "2", "waste_percentage": 10, "price_per_unit": 100.0,
          "unit_of_measure": "m²", "material_code": "", "section_multiplier": 2.0}
    it.update(over)
    return it


def test_the_typed_quantity_is_costed_as_typed_no_waste_no_multiplier():
    from app.formula_engine import calculate_bom
    res = calculate_bom([_item(qty_override=8.0, qty_override_reason=REASON)], {})
    ln = res["items"][0]
    assert ln["quantity"] == 8.0, "the typed number, not 8 x 2 x 1.10"
    assert ln["line_cost"] == 800.0 and res["grand_total"] == 800.0, "line cost = typed quantity x unit price"
    assert ln["qty_override"] == 8.0
    assert ln["qty_calculated"] == pytest.approx(2 * 2.0 * 1.10), "the template's quantity is kept beside it"
    assert ln["qty_override_reason"] == REASON
    # negative control: the same line without the key is the template's quantity (multiplier and waste applied)
    plain = calculate_bom([_item()], {})["items"][0]
    assert plain["quantity"] == pytest.approx(4.4) and plain["line_cost"] == pytest.approx(440.0)


def test_without_the_key_every_line_is_byte_identical():
    """The audit cannot move: a payload without quantities leaves every line, and the whole result, byte-identical."""
    from app.formula_engine import calculate_bom
    from app.services import qty_override
    items = [_item(bom_id=1), _item(bom_id=2, formula_expression="length*width", waste_percentage=2.5),
             _item(bom_id=3, free_hand=True, quantity=3, free_hand_key="f1")]
    before = json.dumps(calculate_bom(copy.deepcopy(items), DIMS), sort_keys=True)
    after_items = copy.deepcopy(items)
    qty_override.apply(after_items, {}, {})
    qty_override.apply(after_items, {"999": 5.0}, {"999": REASON})      # a row this body does not have
    after = json.dumps(calculate_bom(after_items, DIMS), sort_keys=True)
    assert after == before
    assert "qty_override" not in before and "qty_calculated" not in before
    # negative control: one quantity changes exactly that line, and only that line
    marked = copy.deepcopy(items)
    qty_override.apply(marked, {"2": 5.0}, {"2": REASON})
    res = calculate_bom(marked, DIMS)
    plain = json.loads(before)
    assert [i for i, (a, b) in enumerate(zip(plain["items"], res["items"])) if a != b] == [1]


def test_a_free_hand_line_is_never_marked():
    from app.services import qty_override
    items = [_item(bom_id=3, free_hand=True, quantity=3, free_hand_key="f1"), _item(bom_id=4)]
    qty_override.apply(items, {"3": 9.0, "4": 9.0}, {"3": REASON, "4": REASON})
    assert "qty_override" not in items[0] and items[1]["qty_override"] == 9.0   # (the second: the control)


# ── 2. the one validator: HTTP 400 in plain words ────────────────────────────
@pytest.mark.parametrize("qty,reason,message", [
    (-1, REASON, "NOT_A_NUMBER"),
    ("lots", REASON, "NOT_A_NUMBER"),
    (True, REASON, "NOT_A_NUMBER"),
    (None, REASON, "NOT_A_NUMBER"),
    (float("nan"), REASON, "NOT_A_NUMBER"),
    (float("inf"), REASON, "NOT_A_NUMBER"),
    (8, "abcd", "NO_REASON"),
    (8, "  abcd   ", "NO_REASON"),
    (8, "", "NO_REASON"),
    (8, None, "NO_REASON"),
])
def test_the_validator_refuses_in_plain_words(qty, reason, message):
    from fastapi import HTTPException
    from app.services import qty_override
    body = {"qty_overrides": {"12": qty}, "qty_override_reasons": {"12": reason}}
    with pytest.raises(HTTPException) as e:
        qty_override.from_body(body)
    assert e.value.status_code == 400
    assert e.value.detail == getattr(qty_override, message)
    assert "qty_override" not in e.value.detail, "plain words, never a field name"


def test_the_validator_refuses_a_key_that_is_not_a_line_and_an_unreadable_map():
    from fastapi import HTTPException
    from app.services import qty_override
    for body, msg in (({"qty_overrides": {"abc": 2}, "qty_override_reasons": {"abc": REASON}}, qty_override.NOT_A_LINE),
                      ({"qty_overrides": [2]}, qty_override.NOT_A_MAP),
                      ({"qty_overrides": {"1": 2}, "qty_override_reasons": "why"}, qty_override.NOT_A_MAP)):
        with pytest.raises(HTTPException) as e:
            qty_override.from_body(body)
        assert (e.value.status_code, e.value.detail) == (400, msg)


def test_the_validator_accepts_zero_five_characters_and_keeps_four_decimals():
    from app.services import qty_override
    assert qty_override.from_body({}) == ({}, {})
    assert qty_override.from_body({"qty_overrides": None}) == ({}, {})
    assert qty_override.from_body({"qty_overrides": {}}) == ({}, {})
    q, r = qty_override.from_body({"qty_overrides": {"5": 0, " 6 ": "2.123456"},
                                   "qty_override_reasons": {"5": "abcde", "6": "  none needed  "}})
    assert q == {"5": 0.0, "6": 2.1235} and r == {"5": "abcde", "6": "none needed"}


# ── fixtures (DB) ────────────────────────────────────────────────────────────
@pytest.fixture(scope="module")
def app_mod():
    import app.main as m
    from starlette.testclient import TestClient
    with TestClient(m.app):            # startup seeds the admin user + permissions
        yield m


@pytest.fixture(scope="module")
def client(app_mod):
    from starlette.testclient import TestClient
    with TestClient(app_mod.app) as c:
        yield c


def _purge() -> None:
    """Marker rows, child-first by id (never TRUNCATE)."""
    from app.database import (BillOfMaterial, CalculationRecord, Customer, Material, SessionLocal, TrailerType,
                              User, UserSession)
    from sqlalchemy import or_
    with SessionLocal() as db:
        tids = [t.id for t in db.query(TrailerType).filter(TrailerType.name.like(f"{MARK}%")).all()]
        cids = [c.id for c in db.query(Customer).filter(Customer.name.like(f"{MARK}%")).all()]
        conds = []
        if tids:
            conds.append(CalculationRecord.trailer_type_id.in_(tids))
        if cids:
            conds.append(CalculationRecord.customer_id.in_(cids))
        if conds:
            for rec in db.query(CalculationRecord).filter(or_(*conds)).all():
                db.delete(rec)
        db.flush()
        if tids:
            db.query(BillOfMaterial).filter(BillOfMaterial.trailer_type_id.in_(tids)).delete(synchronize_session=False)
            db.query(TrailerType).filter(TrailerType.id.in_(tids)).delete(synchronize_session=False)
        db.query(Material).filter_by(material_code=MARK).delete(synchronize_session=False)
        if cids:
            db.query(Customer).filter(Customer.id.in_(cids)).delete(synchronize_session=False)
        uids = [u.id for u in db.query(User).filter(User.username.like(f"{MARK.lower()}_%")).all()]
        if uids:
            db.query(UserSession).filter(UserSession.user_id.in_(uids)).delete(synchronize_session=False)
            db.query(User).filter(User.id.in_(uids)).delete(synchronize_session=False)
        db.commit()


@pytest.fixture(scope="module")
def staged(app_mod, client):
    """A body with a waste line, a plain line and a floor line; a `full` user (Nadie's role) with a session."""
    from app.database import BillOfMaterial, Customer, Material, SessionLocal, TrailerType, User, UserSession
    _purge()
    ids = {}
    with SessionLocal() as db:
        cust = Customer(name=f"{MARK} CUSTOMER")
        tt = TrailerType(name=f"{MARK} BODY", is_active=True, default_length=7.8, default_width=2.6,
                         default_height=2.56)
        db.add_all([cust, tt])
        db.flush()

        def mat(name, price, uom="m²"):
            m = Material(name=name, unit_of_measure=uom, price_per_unit=price, material_code=MARK, is_active=True)
            db.add(m)
            db.flush()
            return m

        def row(m, section, formula, sort, waste=0.0):
            r = BillOfMaterial(trailer_type_id=tt.id, material_id=m.id, formula_expression=formula,
                               waste_percentage=waste, bom_section=section, sort_order=sort)
            db.add(r)
            db.flush()
            return r

        ply = mat(f"{MARK} 12MM PF PLYWOOD", PLY_PRICE)
        screws = mat(f"{MARK} ROOF SCREWS", 1.5, uom="each")
        sides = mat(f"{MARK} 4MM PF PLYWOOD", 68.79)
        ids.update({"customer": cust.id, "tt": tt.id, "mat_ply": ply.id,
                    "floor": row(ply, "FLOOR", "length*width", 10, waste=2.5).id,
                    "screws": row(screws, "ROOF", "length*4", 20).id,
                    "sides": row(sides, "SIDES", "length*height*2", 30).id})
        u = User(username=f"{MARK.lower()}_full_{uuid.uuid4().hex[:6]}", password_hash="x", role="full", email="")
        db.add(u)
        db.flush()
        sid = f"rt13q-{uuid.uuid4().hex[:12]}"
        db.add(UserSession(id=sid, user_id=u.id, role="full", expires_at=None, csrf_token=f"csrf-{sid}"))
        db.commit()
        ids["headers"] = {"Cookie": f"session_id={sid}", "X-CSRF-Token": f"csrf-{sid}"}
    yield ids
    _purge()


def _payload(ids, **over) -> dict:
    p = {"trailer_type_id": ids["tt"], "dimensions": dict(DIMS), "profit_margin": 5, "overrides": {},
         "override_reasons": {}, "chassis": {"enabled": False}, "user_excluded_bom_ids": [],
         "optional_sections_enabled": [], "customer_id": ids["customer"], "ratio_value": 0.55, "ratio_label": "55%",
         "ui_snapshot": {"price_overrides": {}, "ratio": "0.55", "chassis": {"enabled": False}}}
    p.update(over)
    return p


def _qty(ids, q=8.0, reason=REASON) -> dict:
    return {"qty_overrides": {str(ids["floor"]): q}, "qty_override_reasons": {str(ids["floor"]): reason}}


def _line(items, bom_id):
    return next((it for it in items if it.get("bom_id") == bom_id), None)


def _stored(record_id: int) -> dict:
    from app.database import CalculationRecord, SessionLocal
    with SessionLocal() as db:
        return json.loads(db.query(CalculationRecord).filter_by(id=record_id).first().result_json)


def _template_rows(ids) -> list:
    """What the body template holds for this body (rows + material prices) — must never move."""
    from app.database import BillOfMaterial, Material, SessionLocal
    with SessionLocal() as db:
        rows = [(r.id, r.material_id, r.formula_expression, r.waste_percentage, r.unit_price_override,
                 r.variable_value, r.bom_section)
                for r in db.query(BillOfMaterial).filter_by(trailer_type_id=ids["tt"]).order_by(BillOfMaterial.id)]
        prices = [(m.id, m.price_per_unit) for m in db.query(Material).filter_by(material_code=MARK).order_by(Material.id)]
    return rows + prices


def _count_records(ids) -> int:
    from app.database import CalculationRecord, SessionLocal
    with SessionLocal() as db:
        return db.query(CalculationRecord).filter_by(trailer_type_id=ids["tt"]).count()


# ── 3. a `full` user sets a quantity ─────────────────────────────────────────
def test_a_full_user_sets_a_quantity_line_total_is_qty_times_unit_price(client, staged):
    ids = staged
    template_before = _template_rows(ids)
    plain = client.post("/api/calculate", json=_payload(ids), headers=ids["headers"])
    assert plain.status_code == 200, plain.text
    r = client.post("/api/calculate", json=_payload(ids, **_qty(ids)), headers=ids["headers"])
    assert r.status_code == 200, r.text
    res, base = r.json(), plain.json()
    ln, ln0 = _line(res["items"], ids["floor"]), _line(base["items"], ids["floor"])
    assert ln["quantity"] == 8.0 and ln["line_cost"] == round(8.0 * PLY_PRICE, 2)
    assert ln["qty_override"] == 8.0 and ln["qty_override_reason"] == REASON
    assert ln["qty_calculated"] == pytest.approx(7.8 * 2.6 * 1.025, abs=1e-4) == ln0["quantity"]
    # the other lines are untouched, and the total moves by exactly the line's difference
    for bid in (ids["screws"], ids["sides"]):
        assert _line(res["items"], bid) == _line(base["items"], bid)
    assert res["grand_total"] == pytest.approx(base["grand_total"] - ln0["line_cost"] + ln["line_cost"], abs=0.01)
    # the template row (and its material's price) did not move
    assert _template_rows(ids) == template_before
    # negative control: without the quantity the line is the template's (no marker keys at all)
    assert ln0["quantity"] != 8.0 and "qty_override" not in ln0 and "qty_calculated" not in ln0


def test_a_reason_under_five_characters_is_refused_by_the_server_and_nothing_is_saved(client, staged):
    from app.services import qty_override
    ids = staged
    n = _count_records(ids)
    for path in ("/api/calculate", "/api/approve"):
        r = client.post(path, json=_payload(ids, **_qty(ids, reason="abcd")), headers=ids["headers"])
        assert r.status_code == 400, (path, r.text)
        assert r.json()["detail"] == qty_override.NO_REASON
    r = client.post("/api/approve", json=_payload(ids, **_qty(ids, q=-2)), headers=ids["headers"])
    assert r.status_code == 400 and r.json()["detail"] == qty_override.NOT_A_NUMBER
    assert _count_records(ids) == n, "a refused save writes nothing"
    # negative control: five characters is enough
    r = client.post("/api/calculate", json=_payload(ids, **_qty(ids, reason="abcde")), headers=ids["headers"])
    assert r.status_code == 200, r.text


def test_a_quote_without_quantities_is_stored_exactly_as_before(client, staged):
    ids = staged
    r = client.post("/api/approve", json=_payload(ids), headers=ids["headers"])
    assert r.status_code == 200, r.text
    raw = json.dumps(_stored(r.json()["record_id"]))
    assert "qty_override" not in raw and "qty_calculated" not in raw
    g = client.get(f"/api/calculations/{r.json()['record_id']}", headers=ids["headers"]).json()
    assert g["qty_overrides"] == {} and g["qty_override_reasons"] == {}
    ids["plain_rec"] = r.json()["record_id"]


# ── 4. saved, restored on Edit, kept by the frozen edit ──────────────────────
def test_save_and_edit_round_trip_keeps_the_quantity(client, staged):
    ids = staged
    snap = {"price_overrides": {}, "ratio": "0.55", "chassis": {"enabled": False},
            "qty_overrides": {str(ids["floor"]): {"qty": 8.0, "reason": REASON}}}
    # "Save as new costing" — the quote without quantities above was saved for the same customer seconds ago
    r = client.post("/api/approve", json=_payload(ids, ui_snapshot=snap, version_action="save_as_new", **_qty(ids)),
                    headers=ids["headers"])
    assert r.status_code == 200, r.text
    rid = r.json()["record_id"]
    ids["rec"] = rid
    data = _stored(rid)
    key, name = str(ids["floor"]), f"{MARK} 12MM PF PLYWOOD"
    assert data["qty_overrides"] == {key: 8.0}
    assert data["qty_override_reasons_by_bom"] == {key: REASON}
    assert data["qty_override_reasons_by_name"] == {name: REASON}
    assert data["input_state"]["qty_overrides"] == {key: 8.0}
    assert data["input_state"]["qty_override_reasons"] == {key: REASON}
    assert data["input_state"]["ui_snapshot"]["qty_overrides"][key]["qty"] == 8.0
    assert _line(data["items"], ids["floor"])["quantity"] == 8.0
    # Edit: the GET hands the page its quantities back
    g = client.get(f"/api/calculations/{rid}", headers=ids["headers"]).json()
    assert g["qty_overrides"] == {key: 8.0} and g["qty_override_reasons"] == {key: REASON}
    assert g["frozen_capable"] is True
    # the frozen re-open (payload carries the restored quantities) is the saved quote, to the cent
    fz = {"frozen_record_id": rid, "trailer_type_id": ids["tt"], "dimensions": dict(DIMS), "profit_margin": 5,
          "overrides": {}, "override_reasons": {}, "user_excluded_bom_ids": [], "optional_sections_enabled": [],
          "ratio_value": 0.55, "ratio_label": "55%",
          "qty_overrides": g["qty_overrides"], "qty_override_reasons": g["qty_override_reasons"]}
    calc = client.post("/api/calculate", json=fz, headers=ids["headers"]).json()
    assert _line(calc["items"], ids["floor"])["quantity"] == 8.0
    assert calc["grand_total"] == pytest.approx(data["grand_total"], abs=0.005)
    # Overwrite at saved prices keeps it
    r = client.post("/api/approve", json={**fz, "customer_id": ids["customer"], "edit_record_id": rid,
                                          "version_action": "overwrite", "ui_snapshot": snap,
                                          "screen": {"grand_total": calc["grand_total"], "net_total": calc["net_total"]}},
                    headers=ids["headers"])
    assert r.status_code == 200, r.text
    again = _stored(rid)
    assert again["qty_overrides"] == {key: 8.0} and again["input_state"]["qty_overrides"] == {key: 8.0}
    assert _line(again["items"], ids["floor"])["qty_override_reason"] == REASON
    # a size change on the frozen quote: the typed quantity stays as typed, the calculated one follows the size
    big = client.post("/api/calculate", json={**fz, "dimensions": {**DIMS, "length": 9.0}}, headers=ids["headers"]).json()
    bl = _line(big["items"], ids["floor"])
    assert bl["quantity"] == 8.0 and bl["qty_calculated"] == pytest.approx(9.0 * 2.6 * 1.025, abs=1e-4)
    # a page older than RT13 sends no key: the quote keeps the quantities it was saved with
    old_page = {k: v for k, v in fz.items() if k not in ("qty_overrides", "qty_override_reasons")}
    assert _line(client.post("/api/calculate", json=old_page, headers=ids["headers"]).json()["items"],
                 ids["floor"])["quantity"] == 8.0
    # negative control: the payload is the authority — {} (the user reverted it) goes back to the saved formula's
    rev = client.post("/api/calculate", json={**fz, "qty_overrides": {}, "qty_override_reasons": {}},
                      headers=ids["headers"]).json()
    rl = _line(rev["items"], ids["floor"])
    assert rl["quantity"] == pytest.approx(7.8 * 2.6 * 1.025, abs=1e-4) and "qty_override" not in rl


def test_a_reverted_quantity_leaves_no_stale_key_on_the_frozen_save(client, staged):
    ids = staged
    rid = ids["rec"]
    fz = {"frozen_record_id": rid, "trailer_type_id": ids["tt"], "dimensions": dict(DIMS), "profit_margin": 5,
          "overrides": {}, "override_reasons": {}, "user_excluded_bom_ids": [], "optional_sections_enabled": [],
          "ratio_value": 0.55, "ratio_label": "55%", "qty_overrides": {}, "qty_override_reasons": {}}
    calc = client.post("/api/calculate", json=fz, headers=ids["headers"]).json()
    snap = {"price_overrides": {}, "ratio": "0.55", "chassis": {"enabled": False}}
    r = client.post("/api/approve", json={**fz, "customer_id": ids["customer"], "edit_record_id": rid,
                                          "version_action": "new_version", "ui_snapshot": snap,
                                          "screen": {"grand_total": calc["grand_total"], "net_total": calc["net_total"]}},
                    headers=ids["headers"])
    assert r.status_code == 200, r.text
    new = _stored(r.json()["record_id"])
    raw = json.dumps({k: v for k, v in new.items() if k != "repriced"})
    assert "qty_override" not in raw, "the carried-over input_state lost the reverted quantity too"
    # negative control: the revision it came from still has it
    assert _stored(rid)["input_state"]["qty_overrides"] == {str(ids["floor"]): 8.0}


# ── 5. "Update to today's prices" carries it ─────────────────────────────────
def test_update_to_todays_prices_carries_the_quantity_into_the_new_revision(client, staged):
    from app.database import Material, SessionLocal
    ids = staged
    rid = ids["rec"]
    with SessionLocal() as db:
        db.query(Material).filter_by(id=ids["mat_ply"]).first().price_per_unit = 90.0
        db.commit()
    try:
        today = _payload(ids, **_qty(ids))
        prev = client.post(f"/api/calculations/{rid}/reprice-preview", json=today, headers=ids["headers"])
        assert prev.status_code == 200, prev.text
        kinds = {ln["bom_id"]: ln["kind"] for ln in prev.json()["comparison"]["lines"]}
        assert kinds.get(ids["floor"]) == "price", "the quantity is carried: only the price changes on that line"
        # negative control: without the quantity the comparison shows the line's quantity moving back too
        prev0 = client.post(f"/api/calculations/{rid}/reprice-preview", json=_payload(ids), headers=ids["headers"])
        assert {ln["bom_id"]: ln["kind"] for ln in prev0.json()["comparison"]["lines"]}.get(ids["floor"]) == "qty_price"
        # Apply → the screen → Save as a new revision
        screen = client.post("/api/calculate", json={**today, "repriced_from_record_id": rid},
                             headers=ids["headers"]).json()
        r = client.post("/api/approve", json={**today, "repriced_from_record_id": rid, "edit_record_id": rid,
                                              "version_action": "new_version",
                                              "screen": {"grand_total": screen["grand_total"],
                                                         "net_total": screen["net_total"]}},
                        headers=ids["headers"])
        assert r.status_code == 200, r.text
        new = _stored(r.json()["record_id"])
        ln = _line(new["items"], ids["floor"])
        assert ln["quantity"] == 8.0 and ln["unit_price"] == 90.0 and ln["line_cost"] == 720.0
        assert new["qty_overrides"] == {str(ids["floor"]): 8.0}
        assert new["qty_override_reasons_by_bom"] == {str(ids["floor"]): REASON}
    finally:
        with SessionLocal() as db:
            db.query(Material).filter_by(id=ids["mat_ply"]).first().price_per_unit = PLY_PRICE
            db.commit()


# ── 6. the costing view marks the line ───────────────────────────────────────
def test_the_costing_view_marks_a_hand_set_quantity_with_its_reason(client, staged):
    ids = staged
    html = client.get(f"/results/{ids['rec']}", headers=ids["headers"]).text
    assert 'data-testid="qty-override-cell"' in html
    assert f"Quantity set for this quote. Reason: {REASON}" in html
    assert f"qty set for this quote — {REASON}" in html
    assert "1 quantity set for this quote" in html and "#* quantity set for this quote" in html
    cell = re.search(r'data-testid="qty-override-cell"[^>]*>(.*?)</td>', html, re.S).group(1)
    assert "8.0000" in cell and "line-through" in cell and "{:,.4f}".format(7.8 * 2.6 * 1.025) in cell
    # negative control: a quote without one shows none of it
    plain = client.get(f"/results/{ids['plain_rec']}", headers=ids["headers"]).text
    for s in ("qty-override-cell", "Quantity set for this quote", "qty set for this quote", "quantity set for this quote"):
        assert s not in plain, s


# ── 7. the page: the menu item, the window, the payloads ─────────────────────
def test_the_menu_item_sits_under_the_price_item_and_the_window_shows_no_price():
    html = CALC_HTML.read_text(encoding="utf-8")
    i_price, i_qty, i_sec = (html.index('onclick="ctxEditQuoteOnly()"'), html.index('id="ctx-edit-qty-item"'),
                             html.index('id="ctx-edit-permanent-section-item"'))
    assert i_price < i_qty < i_sec
    assert "Edit quantity for this quote" in html and "Highlighted red · not saved to the template" in html
    modal = html[html.index('id="modal-quote-qty"'):html.index("<!-- Taping block permanent-edit warning modal -->")]
    assert "costed exactly as typed (waste is not added)" in modal
    assert "Revert to calculated" in modal and "minimum 5 characters" in modal
    # no price in the quantity window (the price modal's "Current price" leak stays queued for the role review)
    assert "price" not in re.sub(r"<[^>]+>", " ", modal).lower().replace("quote", "")
    js = CALC_JS.read_text(encoding="utf-8")
    fn = js[js.index("function openQuoteQtyModal("):js.index("function saveQuoteQty(")]
    assert "price" not in fn.lower() and "fmt(" not in fn, "the window is filled with quantities only"
    # negative control: the price window does show the price
    assert "Current price" in html


def test_the_saved_quote_payload_always_carries_the_key_and_a_live_one_only_when_set():
    js = CALC_JS.read_text(encoding="utf-8")
    frozen = js[js.index("function _buildFrozenPayload("):js.index("async function runCalc(")]
    assert "qty_overrides: _qtyOverridesPayload().qty" in frozen
    live = js[js.index("function _buildCalcPayload("):js.index("function _buildFrozenPayload(")]
    assert "if (Object.keys(_qo.qty).length)" in live and "payload.qty_overrides = _qo.qty" in live
    # the client refuses a short reason before anything is sent
    save = js[js.index("function saveQuoteQty("):js.index("function revertQuoteQty(")]
    assert "reason.length < 5" in save and save.index("reason.length < 5") < save.index("runCalc()")


def test_the_audit_probe_never_sets_a_quantity():
    """The costing audit drives the engine with no quantities, so this lane cannot move it (CI's audit packs are the
    end-to-end proof)."""
    root = APP.parents[0] / "tools" / "costing_audit"
    srcs = "".join(p.read_text(encoding="utf-8") for p in root.rglob("*.py")) if root.exists() else ""
    assert srcs, "the audit tool is where it was"
    assert "qty_override" not in srcs
