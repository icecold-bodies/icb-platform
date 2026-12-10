"""RT13 Phase 1 — "Edit quantity for this quote" (journey, RT13_RULING_1B).

A `full` user (Nadie's role) costs a body, right-clicks a line, picks "Edit quantity for this quote", types the
quantity and a reason, sees the line marked (the typed number in red with *, the calculated one struck below, the
reason as the tooltip, line cost = quantity x unit price), saves, reopens the quote for Edit and sees the mark, then
opens the costing view and sees it there. A reason under 5 characters is refused on the page before anything is sent.

Negative controls (F6): RT13_NC=reason|mark patches the served calculator.js — `reason` removes the page's reason
check (the server must then refuse it in plain words and the page must say so), `mark` removes the Qty cell's mark
(the mark assertions must fail); RT13_NC=spa serves the MES costing page the saved lines without their own quantity
keys (its mark must go). Never set in CI.

Marker rows RT13J* only — created and purged here. Base-aware (MES_BASE), so this file can run alone on a side port
against an isolated test DB.
"""
from __future__ import annotations

import json
import os

import pytest
from playwright.sync_api import Page, expect

from _common import _DEFAULT_BASE, shot, wait_calculator_ready  # noqa: E402

T = 20_000
JOURNEY = "quote_quantity"
MARK = "RT13J"
USER = "rt13j_full"
PLY_PRICE = 86.58
REASON = "Customer supplies own floor ply - 8 sheets"
QTY_TIP = f"Quantity set for this quote. Reason: {REASON}"


def _base() -> str:
    return os.environ.get("MES_BASE", _DEFAULT_BASE).rstrip("/")


# ── negative controls: the served file with one guard removed ────────────────
_NC = {
    "reason": [("  if (reason.length < 5) {\n    reasonEl.classList.add('input-error');",
                "  if (false) {\n    reasonEl.classList.add('input-error');")],
    "mark": [("      const isQtyOv     = it.qty_override != null;", "      const isQtyOv     = false;")],
}


def _install_nc(page: Page) -> None:
    nc = os.environ.get("RT13_NC", "").strip()
    if nc not in _NC:                     # none, or `spa` (that one is served below, on the MES app's page)
        assert nc in ("", "spa"), f"unknown RT13_NC={nc!r}"
        return
    subs = _NC[nc]

    def handler(route):
        resp = route.fetch()
        body = resp.text().replace("\r\n", "\n")
        for old, new in subs:
            assert body.count(old) == 1, f"NC {nc}: anchor not found exactly once: {old[:60]!r}"
            body = body.replace(old, new)
        route.fulfill(response=resp, body=body)
    page.route("**/static/js/calculator.js*", handler)


# ── the fixture ──────────────────────────────────────────────────────────────
def _purge(db) -> None:
    from sqlalchemy import text
    db.execute(text("DELETE FROM icb_costings.calculations c USING icb_costings.customers cu "
                    "WHERE c.customer_id = cu.id AND cu.name LIKE 'RT13J%'"))
    db.execute(text("DELETE FROM icb_costings.calculations WHERE trailer_type_id IN "
                    "(SELECT id FROM icb_costings.trailer_types WHERE name LIKE 'RT13J%')"))
    db.execute(text("DELETE FROM icb_costings.bill_of_materials WHERE trailer_type_id IN "
                    "(SELECT id FROM icb_costings.trailer_types WHERE name LIKE 'RT13J%')"))
    db.execute(text("DELETE FROM icb_costings.trailer_types WHERE name LIKE 'RT13J%'"))
    db.execute(text("DELETE FROM icb_costings.materials WHERE material_code = 'RT13J'"))
    db.execute(text("DELETE FROM icb_costings.customers WHERE name LIKE 'RT13J%'"))
    db.execute(text("DELETE FROM user_sessions WHERE user_id IN (SELECT id FROM users WHERE username = :u)"), {"u": USER})
    db.execute(text("DELETE FROM users WHERE username = :u"), {"u": USER})
    db.commit()


@pytest.fixture(scope="module")
def staged(live_server: str):
    from app.database import BillOfMaterial, Customer, Material, SessionLocal, TrailerType, User
    ids = {}
    with SessionLocal() as db:
        _purge(db)
        cust = Customer(name=f"{MARK} CUSTOMER")
        tt = TrailerType(name=f"{MARK} BODY", is_active=True, default_length=7.8, default_width=2.6,
                         default_height=2.56)
        db.add_all([cust, tt, User(username=USER, password_hash="x", role="full", email="")])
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

        ids.update({"customer": cust.id, "tt": tt.id,
                    "floor": row(mat(f"{MARK} 12MM PF PLYWOOD", PLY_PRICE), "FLOOR", "length*width", 10, waste=2.5).id,
                    "screws": row(mat(f"{MARK} ROOF SCREWS", 1.5, uom="each"), "ROOF", "length*4", 20).id})
        db.commit()
    yield ids
    with SessionLocal() as db:
        _purge(db)


def _stored(record_id: int) -> dict:
    from app.database import CalculationRecord, SessionLocal
    with SessionLocal() as db:
        return json.loads(db.query(CalculationRecord).filter_by(id=record_id).first().result_json)


def _login_full(page: Page) -> None:
    base = _base()
    r = page.request.post(f"{base}/api/mes/autologin", data={"username": USER}, headers={"Origin": base})
    assert r.ok, f"autologin as {USER!r} failed: HTTP {r.status}"


def _row(page: Page, bom_id: int):
    return page.locator(f"tr.calc-grp-row[data-bom-id='{bom_id}']")


def _show_row(page: Page, bom_id: int) -> None:
    """Open the row's section if it is collapsed (the calculator remembers collapsed groups)."""
    row = _row(page, bom_id)
    expect(row).to_have_count(1, timeout=T)
    if not row.is_visible():
        gid = row.get_attribute("data-cat-group")
        page.locator(f".calc-grp-hdr[data-cat-id='{gid}']").click()
    expect(row).to_be_visible(timeout=T)
    row.scroll_into_view_if_needed()


def _calc_shot(page: Page, name: str) -> None:
    """A calculator screenshot whose customer list shows the marker customer only (G4: no customer names in a
    committed file). The search keeps the selected customer."""
    page.fill("#cust-search", MARK)
    expect(page.locator("#cust-select option")).to_have_count(2, timeout=T)     # "— No customer —" + the marker
    shot(page, name, journey=JOURNEY)


def _line(page: Page, bom_id: int) -> dict:
    return page.evaluate("(b) => (lastResult.items || []).find(i => i.bom_id === b) || null", bom_id)


def _open_qty_window(page: Page, bom_id: int) -> None:
    _show_row(page, bom_id)
    _row(page, bom_id).locator("td").first.click(button="right")
    menu = page.locator("#bom-ctx-menu")
    expect(menu).to_be_visible(timeout=T)
    item = page.locator("[data-testid='ctx-edit-qty']")
    expect(item).to_be_visible()
    expect(item).to_contain_text("Edit quantity for this quote")
    # it sits right under "Edit price for this quote"
    labels = menu.locator(".ctx-menu-item:visible").all_inner_texts()
    assert labels[0].startswith("✎") or "Edit price for this quote" in labels[0], labels
    assert "Edit quantity for this quote" in labels[1], labels
    item.click()
    expect(page.locator("#modal-quote-qty")).to_be_visible(timeout=T)


# ── the journey ──────────────────────────────────────────────────────────────
def test_a_full_user_sets_a_quantity_saves_reopens_and_sees_the_mark(page: Page, live_server: str, staged) -> None:
    ids = staged
    _install_nc(page)
    _login_full(page)
    page.goto("/mes/calculator?stay=1")
    wait_calculator_ready(page)
    page.select_option("#trailer-select", str(ids["tt"]))
    _show_row(page, ids["floor"])
    expect(page.locator("#calc-status")).to_have_text("", timeout=T)
    calc = _line(page, ids["floor"])["quantity"]
    assert calc == pytest.approx(7.8 * 2.6 * 1.025, abs=1e-3), "the template's quantity, waste included"

    # ── the menu item and its window (mock-up 04) ──
    _open_qty_window(page, ids["floor"])
    modal = page.locator("#modal-quote-qty")
    expect(page.locator("#qqty-current")).to_contain_text(f"{calc:.3f}".replace(".", ",").rstrip("0").rstrip(","))
    expect(modal).to_contain_text("costed exactly as typed (waste is not added)")
    assert "price" not in modal.inner_text().lower().replace("quote", ""), "no price in the quantity window"
    expect(page.locator("#qqty-revert")).to_be_hidden()
    _calc_shot(page, "01-quantity-window")

    # ── a reason under 5 characters is refused on the page; nothing is sent ──
    sent = []
    page.on("request", lambda req: sent.append(req.url) if "/api/calculate" in req.url else None)
    page.fill("#qqty-input", "8")
    page.fill("#qqty-reason", "abcd")
    page.click("#qqty-apply")
    if os.environ.get("RT13_NC", "").strip() == "reason":
        # the page's check is gone: the server refuses in plain words and the page shows them
        from app.services.qty_override import NO_REASON
        expect(page.locator("#toast-container .toast-msg").last).to_contain_text(NO_REASON, timeout=T)
    expect(modal).to_be_visible()
    expect(page.locator("#qqty-reason-hint")).to_have_text("Reason is required (minimum 5 characters).")
    page.wait_for_timeout(900)                                   # longer than the 700 ms debounce
    assert not sent, f"a calculation was sent with a 4-character reason: {sent}"
    assert _line(page, ids["floor"])["quantity"] == pytest.approx(calc), "the line did not change"

    # ── the reason given: the line is costed at the typed number, and marked ──
    page.fill("#qqty-reason", REASON)
    page.click("#qqty-apply")
    expect(modal).to_be_hidden(timeout=T)
    expect(page.locator("#calc-status")).to_have_text("", timeout=T)
    ln = _line(page, ids["floor"])
    assert ln["quantity"] == 8.0 and ln["line_cost"] == pytest.approx(round(8.0 * PLY_PRICE, 2), abs=0.005), ln
    _show_row(page, ids["floor"])
    cell = _row(page, ids["floor"]).locator("[data-testid='calc-qty']")
    expect(cell).to_have_class("price-override-cell", timeout=T)
    expect(cell).to_have_attribute("data-tooltip", QTY_TIP)
    expect(cell).to_contain_text("8 m²")
    expect(cell.locator(".override-badge")).to_have_text("*")
    struck = cell.locator("[data-testid='qty-calculated']")
    expect(struck).to_have_css("text-decoration-line", "line-through")
    expect(struck).to_contain_text(f"{calc:.3f}".replace(".", ",").rstrip("0").rstrip(","))
    _calc_shot(page, "02-marked-quantity")

    # ── save ──
    page.evaluate("(c) => setCustomer(c, null, null)", ids["customer"])
    page.click("#approve-btn")
    for _ in range(100):
        rid = page.evaluate("() => lastRecordId")
        if rid:
            break
        page.wait_for_timeout(100)
    assert rid, "the save did not complete"
    data = _stored(rid)
    assert data["qty_overrides"] == {str(ids["floor"]): 8.0}
    assert data["qty_override_reasons_by_bom"] == {str(ids["floor"]): REASON}

    # ── reopen for Edit: the saved quote shows the mark, and the window remembers it ──
    page.goto(f"/mes/calculator?edit={rid}&stay=1")
    expect(page.locator("[data-testid='frozen-saved-line']")).to_be_visible(timeout=T)
    _show_row(page, ids["floor"])
    cell = _row(page, ids["floor"]).locator("[data-testid='calc-qty']")
    expect(cell).to_have_class("price-override-cell", timeout=T)
    expect(cell).to_have_attribute("data-tooltip", QTY_TIP)
    _calc_shot(page, "03-reopened-marked")
    _open_qty_window(page, ids["floor"])
    expect(page.locator("#qqty-input")).to_have_value("8")
    expect(page.locator("#qqty-reason")).to_have_value(REASON)
    expect(page.locator("#qqty-revert")).to_be_visible()
    page.click("#modal-quote-qty .modal-footer .btn-outline >> text=Cancel")

    # ── the costing view ──
    page.goto(f"/results/{rid}?skin=mes")
    qcell = page.locator("[data-testid='qty-override-cell']")
    expect(qcell).to_be_visible(timeout=T)
    expect(qcell).to_have_attribute("title", QTY_TIP)
    expect(page.locator("[data-testid='qty-override-note']")).to_contain_text(f"qty set for this quote — {REASON}")
    expect(page.locator("[data-testid='qty-override-summary']")).to_contain_text("1 quantity set for this quote")
    qcell.scroll_into_view_if_needed()
    shot(page, "04-costing-view", journey=JOURNEY)

    # ── the MES app's costing page draws its own bill of materials from the saved lines: marked there too ──
    if os.environ.get("RT13_NC", "").strip() == "spa":
        # negative control: the page's lines without their own quantity keys — the mark must go with them
        def strip(route):
            resp = route.fetch()
            body = resp.json()
            for it in (body.get("saved_result") or {}).get("items") or []:
                for k in ("qty_override", "qty_calculated", "qty_override_reason"):
                    it.pop(k, None)
            route.fulfill(response=resp, json=body)
        page.route(f"**/api/calculations/{rid}", strip)
    page.goto("/mes-app/costings")
    expect(page.get_by_test_id("costings-table")).to_be_visible(timeout=T)
    page.locator("[data-testid='costing-row']").filter(has_text=data_quote(rid)).first.click()
    row = page.locator(f"[data-testid='live-bom-row'][data-bom-id='{ids['floor']}']")
    expect(row).to_be_visible(timeout=T)
    spa = row.get_by_test_id("live-bom-qty-override")
    expect(spa).to_have_attribute("title", QTY_TIP)
    expect(spa).to_contain_text("8,0000")
    expect(row.get_by_test_id("live-bom-qty-note")).to_contain_text(f"qty set for this quote — {REASON}")
    # the other line carries no mark (the control)
    other = page.locator(f"[data-testid='live-bom-row'][data-bom-id='{ids['screws']}']")
    expect(other.get_by_test_id("live-bom-qty-override")).to_have_count(0)
    row.scroll_into_view_if_needed()
    shot(page, "05-mes-costing-page", journey=JOURNEY)


def data_quote(record_id: int) -> str:
    from app.database import CalculationRecord, SessionLocal
    with SessionLocal() as db:
        return db.query(CalculationRecord).filter_by(id=record_id).first().quote_number
