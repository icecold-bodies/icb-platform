import asyncio
import json
import logging
import platform
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from sqlalchemy import text as sqltext   # v1.49 — cross-schema reference checks
from sqlalchemy.orm import Session

from ..database import (
    get_db,
    TrailerType, BillOfMaterial, BOMSection,
    CalculationRecord, Customer, CustomerContact, CustomerEndUser, Formula, GlobalVariable,
)
from ..deps import get_current_user, user_can
from ..integration_auth import integration_identity_if_bearer, integration_readable  # v1.43 — GET /api/calculations/{id} token read (ADR 0038)
from ..services import (
    _bom_load_options,
    _compute_skin_formula_cost, _compute_taping_block_cost, _compute_floor_plate_cost,
    _compute_mounting_cleat_cost,
    compute_chassis_cost, resolve_report_template, strip_excluded_items,
    get_section_snapshot, get_formula_lib, get_global_vars,
)
from ..services import costing_attribution as attribution   # v1.52 — capture-for-user (rep vs creator)
from ..services.bom_order import order_result_items        # v1.54 — the calculator's BOM line order
from ..services import free_hand   # v1.47 Lane C — free-hand lines + REPAIRS mode
from ..services import insulation_foam as pu_foam   # v1.51 — 32D PU FOAM vs 4G FOAM
from ..services import rule_guard                   # RT6 — Burt's insulation rules, enforced from the family
from ..services import frozen_quote                 # RT8 — a re-opened quote is the saved quote
from ..services import revisions                    # RT10 — REV n, the chain, Latest, server numbering
from ..services import qty_override                 # RT13 — quantities set for this quote only
from ..report_engine import letterhead_quote_available   # RT10_RULING_2 — the Generate Quote capability gate
from ..services.frozen_quote import FrozenError
from ..services import quote_document           # v1.51 — print modes
from ..services.quote_document import has_repair_quote_document  # v1.48
from ..templates_config import templates
from ..services import body_family
from ..quote_numbering import (assign_quote_number, allocate_series_number,
                               SERIES_REPAIR_DOC)
from app.formula_engine import calculate_bom, evaluate_formula

router = APIRouter()

_approve_lock = asyncio.Lock()


def _attach_formula_debug(result: dict, body_vars: dict, formula_lib: dict,
                          global_vars: dict | None = None) -> None:
    """Attach body_variables, resolved formula-library values, and global variables
    to the result dict so the client tooltip can show substituted expressions."""
    geo = result.get("geometry", {})
    result["body_variables"] = {k: round(float(v), 6) for k, v in body_vars.items()}
    result["global_variables"] = {k: round(float(v), 6) for k, v in (global_vars or {}).items()}
    resolved = {}
    for name, expr in formula_lib.items():
        try:
            resolved[name] = round(evaluate_formula(expr, geo, body_vars, formula_lib), 6)
        except Exception:
            resolved[name] = 0.0
    result["formula_library_resolved"] = resolved


_REAR_DOOR_GROUPS = ("DRD", "SRD")
_INSULATION_LOCATIONS = ("FRONT", "SIDES", "ROOF", "FLOOR")


def _derive_body_options_display(bom_rows: list, input_state: dict, saved_body_variables: dict | None) -> dict | None:
    """Read-only decode of a saved costing's door/insulation/floor-type choices
    for display on the costing detail page. Pure function of BOM master data
    (current) + the record's saved input_state/body_variables — never mutates
    anything, never invents a value. Returns None when nothing is derivable
    (pre-input_state legacy record with no usable body_variables either)."""
    body_opt_sel = {str(k): bool(v) for k, v in (input_state.get("body_option_selections") or {}).items()}
    ui_snapshot = input_state.get("ui_snapshot") or {}
    ui_body_vars = ui_snapshot.get("body_variables") or {}
    drd_srd = ui_snapshot.get("drd_srd") or {}
    saved_body_variables = saved_body_variables or {}

    groups: dict[tuple[str, str], list] = {}
    for row in bom_rows:
        if not row.is_body_option or not row.material:
            continue
        key = (row.body_option_group or "", row.body_option_subgroup or "")
        groups.setdefault(key, []).append(row)

    def thickness_for(row) -> float | None:
        name = row.material.name
        if name in saved_body_variables and saved_body_variables[name] is not None:
            return float(saved_body_variables[name])
        v = ui_body_vars.get(str(row.id))
        if v is not None:
            return float(v)
        if row.variable_value is not None:
            return float(row.variable_value)
        return None

    def insulation_pair(key):
        sibs = groups.get(key) or []
        if len(sibs) != 2:
            return None
        eps = next((r for r in sibs if "EPS" in r.material.name.upper()), None)
        pu = next((r for r in sibs if "PU" in r.material.name.upper()), None)
        if not eps or not pu or eps.id == pu.id:
            return None
        return eps, pu

    def selected_side(pair):
        eps, pu = pair
        eps_sel = body_opt_sel.get(str(eps.id))
        pu_sel = body_opt_sel.get(str(pu.id))
        if eps_sel and not pu_sel:
            return eps, "EPS"
        if pu_sel and not eps_sel:
            return pu, "PU"
        # Legacy fallback (no selections snapshot): the non-zero side of the
        # pair is the one that was quoted (v1.39.10 invariant).
        eps_t = thickness_for(eps) or 0
        pu_t = thickness_for(pu) or 0
        if eps_t and not pu_t:
            return eps, "EPS"
        if pu_t and not eps_t:
            return pu, "PU"
        return None

    panels = []
    rear_door = None
    for (grp, sub), _sibs in groups.items():
        if sub != "INSULATION":
            continue
        pair = insulation_pair((grp, sub))
        if not pair:
            continue
        side = selected_side(pair)
        if not side:
            continue
        row, kind = side
        thickness = thickness_for(row)
        if not thickness:
            continue
        if grp in _REAR_DOOR_GROUPS:
            active = None
            on = [g for g in _REAR_DOOR_GROUPS if drd_srd.get(g)]
            if len(on) == 1:
                active = on[0]
            if active is None:
                active = grp  # legacy fallback: this group's own pair was the only one costed
            if active != grp:
                continue
            rear_door = {"door_type": grp, "insulation": kind, "thickness_m": round(thickness, 6)}
        elif grp in _INSULATION_LOCATIONS:
            panels.append({"location": grp, "insulation": kind, "thickness_m": round(thickness, 6)})

    floor_type = None
    for row in groups.get(("FLOOR", ""), []):
        if body_opt_sel.get(str(row.id)):
            floor_type = row.material.name
            break

    location_order = {loc: i for i, loc in enumerate(_INSULATION_LOCATIONS)}
    panels.sort(key=lambda p: location_order.get(p["location"], 99))

    if not rear_door and not panels and not floor_type:
        return None

    # v1.51 — the PU foam grade the quote was priced at. Read straight off the
    # saved input_state (absent = 32D), never re-derived from prices: the BOM
    # master data moves, the quote does not.
    return {"rear_door": rear_door, "panels": panels, "floor_type": floor_type,
            "insulation_foam": pu_foam.normalise(input_state.get("insulation_foam"))}


# ─── Calculator page ──────────────────────────────────────────────────────────

@router.get("/calculator", response_class=HTMLResponse)
async def calculator_page(request: Request, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login")
    trailers = db.query(TrailerType).filter_by(is_active=True).order_by(TrailerType.name).all()
    return templates.TemplateResponse("calculator.html", {
        "request": request, "user": user, "trailers": trailers,
    })


@router.get("/calculator2", response_class=HTMLResponse)
async def calculator2_page(request: Request, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login")
    trailers = db.query(TrailerType).filter_by(is_active=True).order_by(TrailerType.name).all()
    return templates.TemplateResponse("calculator2.html", {
        "request": request, "user": user, "trailers": trailers,
    })


# ─── Core calculation helper ──────────────────────────────────────────────────

def _build_body_variables(bom_rows) -> dict:
    """Map of {material_name -> variable_value} for is_body_option rows.

    Used by the formula engine to resolve {NAME} tokens in BOM formulas.
    Independent of which variant the user has selected — every named variable
    always resolves to its template-defined value.
    """
    out: dict[str, float] = {}
    for row in bom_rows:
        if row.is_body_option and row.variable_value is not None and row.material:
            out[row.material.name] = float(row.variable_value)
    return out


def _apply_body_variable_overrides(body_vars: dict, overrides) -> None:
    """Overlay caller-supplied body-variable values (keyed by material name) onto
    the template-derived map. Used when editing a saved costing so the recompute
    reproduces the quote's insulation thicknesses (EPS/PU) even if the global
    EPS/PU copy-on-switch has since rewritten the BOM's variable_value on disk.
    No-op when overrides is falsy, so normal calculations are unaffected."""
    if not overrides:
        return
    for name, val in overrides.items():
        try:
            body_vars[str(name)] = float(val)
        except (TypeError, ValueError):
            continue


def _eval_bom_conditions(raw_json: str | None, selected_opt_names: set[str]) -> bool:
    """Evaluate a row's per-item bom_conditions against the current selections.

    Returns True if the row should be included, False if it should be excluded.
    NULL/empty conditions = always include.

    Supported JSON shapes (matches the configurator's PATCH endpoint):
      - Legacy list:           [{"option": str, "equals": "Y"|"N"}, ...]   → include_when
      - {"mode":"exclude", "all":[...]}                                    → exclude_when
      - {"mode":"always_exclude"}                                          → never
    """
    if not raw_json:
        return True
    try:
        parsed = json.loads(raw_json)
    except (ValueError, TypeError):
        return True  # malformed → fail-safe to include
    mode = "include"
    items: list = []
    if isinstance(parsed, list):
        items = parsed
    elif isinstance(parsed, dict):
        raw_mode = (parsed.get("mode") or "include").lower()
        if raw_mode == "always_exclude":
            return False
        if raw_mode == "exclude":
            mode = "exclude"
        items = parsed.get("all") or []
    if not items:
        return True  # no conditions = always include
    all_met = True
    for c in items:
        if not isinstance(c, dict):
            continue
        opt = c.get("option") or ""
        eq = (c.get("equals") or "Y").upper()
        is_on = opt in selected_opt_names
        if eq == "Y" and not is_on:
            all_met = False
            break
        if eq == "N" and is_on:
            all_met = False
            break
    return (not all_met) if mode == "exclude" else all_met


def _build_bom_items(bom_rows, dims, overrides, body_opt_sel, db, excluded_categories=None, trailer=None, flag_overrides=None, include_all_items=False, user_excluded_bom_ids=None, optional_sections_enabled=None, formula_overrides=None, insulation_foam=None):
    """Resolve BOM rows into the bom_items list consumed by calculate_bom().

    When `trailer.configurator_v2` is True, additional gating runs on top of the
    legacy DRD/SRD logic:
      - sections with archived_at set are skipped (Unassigned tray)
      - sections owned by a master (body_option_master_id) only render when that
        master is currently selected (top-level FLOOR TYPE-style gates)
      - per-item bom_conditions JSON is evaluated against the active selections

    flag_overrides (optional): dict[str, bool] sent by the calculator's settings-draft
      panel. Keys are flag aliases (label, flagBindingName, master material name); a True
      value means the flag is ON. These names are merged into selected_opt_names so that
      unbound flags (those without a body-option master row) can still gate bom_conditions.
      For bound flags this is redundant (body_opt_sel already covers them) but harmless.
    """
    selected_opt_names: set[str] = set()
    selected_opt_groups: set[str] = set()
    selected_opt_material_ids: set[int] = set()
    selected_master_row_ids: set[int] = set()

    # v1.51 — PU insulation foam grade. One selection per costing; every PU foam
    # cost line follows it. Stored prices are the 32D side (migration 0046), so
    # 32D leaves the price untouched and 4G scales it by the price-list ratio.
    # Resolved ONCE per build: the factor is a single admin_settings read.
    foam_mult = (pu_foam.price_multiplier(insulation_foam, pu_foam.get_4g_factor(db))
                 if insulation_foam else 1.0)

    if body_opt_sel:
        for row in bom_rows:
            if row.is_body_option and body_opt_sel.get(str(row.id), False):
                selected_opt_names.add(row.material.name)
                selected_opt_material_ids.add(row.material_id)
                selected_master_row_ids.add(row.id)
                if row.body_option_group:
                    selected_opt_groups.add(row.body_option_group)

    # Merge flag_overrides aliases: the calculator's settings-draft panel sends each
    # flag's label, flagBindingName, and bound-master material name as aliases.  When a
    # flag is ON, all its aliases land in selected_opt_names so that bom_conditions
    # referencing any of those strings resolves correctly.  This is the server-side
    # counterpart to the client-side flagOverridesPayload built in calculator.js.
    if flag_overrides:
        for name, is_on in flag_overrides.items():
            if is_on and name:
                selected_opt_names.add(str(name))

    _snap = get_section_snapshot()
    section_mults_by_id      = _snap.mults_by_id
    section_mults_by_name    = _snap.mults_by_name
    section_optional_by_id   = _snap.optional_by_id
    section_optional_by_name = _snap.optional_by_name
    sections_by_id           = _snap.by_id  # values are SectionRow namedtuples
    use_v2 = bool(trailer and getattr(trailer, "configurator_v2", False))

    # Cross-trailer drift resolver: BOMSection rows are global, but
    # bom_sections.body_option_master_id can end up pointing at a master on
    # a *different* trailer (the row gets set during another trailer's
    # configurator save). For v2 gating to behave consistently per-trailer,
    # we resolve the owning master by NAME within the current trailer when
    # the FK points off-trailer. Build the lookup once.
    local_master_by_name: dict[str, int] = {}
    if use_v2:
        for r in bom_rows:
            if r.is_body_option and r.material and r.material.name:
                local_master_by_name.setdefault(r.material.name, r.id)
    # Cache "trailer 51's local master id for the master whose id is X" — X may
    # be off-trailer; the value is the same-named master id on this trailer
    # (or None if no equivalent exists, which means "don't gate by this FK").
    _resolved_owner_cache: dict[int, int | None] = {}
    def _resolve_owning_master_id(fk_id: int) -> int | None:
        if fk_id in _resolved_owner_cache:
            return _resolved_owner_cache[fk_id]
        m = db.query(BillOfMaterial).filter_by(id=fk_id).first()
        if not m:
            _resolved_owner_cache[fk_id] = None
            return None
        if m.trailer_type_id == (trailer.id if trailer else None):
            _resolved_owner_cache[fk_id] = fk_id
            return fk_id
        # Off-trailer master: look up an equivalently-named master on this trailer.
        name = m.material.name if m.material else None
        resolved = local_master_by_name.get(name) if name else None
        _resolved_owner_cache[fk_id] = resolved
        return resolved

    # Groups that use a master ON/OFF toggle — mirrors _DRDSR_TOGGLE_GROUPS in JS.
    _DRDSR_GROUPS = ('DRD', 'SRD')

    user_excluded_set = {int(x) for x in (user_excluded_bom_ids or []) if str(x).strip().lstrip('-').isdigit()}
    # Per-row formula overrides — used by edit-replay so a saved costing reproduces
    # exactly even when the BOM's formula_expression has since changed (e.g. the
    # EPS/PU insulation copy-on-switch rewrites the inactive side's formula).
    formula_overrides = {str(k): v for k, v in (formula_overrides or {}).items()}
    # Optional sections (is_optional=1, e.g. OPTIONAL EXTRAS) default to OFF. The
    # frontend sends the set of section_ids the user has explicitly opted in;
    # any optional row whose section is not in that set is treated as user-
    # excluded so its line_cost is zeroed and it renders struck-through.
    optional_sections_enabled_set = {
        int(x) for x in (optional_sections_enabled or [])
        if str(x).strip().lstrip('-').isdigit()
    }

    bom_items = []
    for row in bom_rows:
        mat = row.material
        # Calculator 2 mode: bypass all body-option gating. Body-option master rows
        # are toggles, not real costed items, so drop them entirely. Items the user
        # ticked off in the UI ride through as soft-excluded (line_cost = 0).
        if include_all_items:
            if row.is_body_option:
                continue
            _excluded_reason = "Excluded by user" if row.id in user_excluded_set else None
            _excluded_by = "user" if _excluded_reason is not None else None
            cat = row.bom_section or (mat.category.name if mat.category else "Uncategorised")
            if excluded_categories and cat in excluded_categories:
                continue
            if row.skin_formula_id and row.skin_formula:
                region = row.skin_formula_region or "standard"
                base_price = _compute_skin_formula_cost(row.skin_formula, region)
            elif row.taping_block_id and row.taping_block:
                base_price = _compute_taping_block_cost(row.taping_block)
            elif row.floor_plate_id and row.floor_plate:
                base_price = _compute_floor_plate_cost(row.floor_plate)
            elif row.mounting_cleat_id and row.mounting_cleat:
                base_price = _compute_mounting_cleat_cost(row.mounting_cleat)
            elif row.unit_price_override is not None:
                base_price = row.unit_price_override
            else:
                base_price = mat.price_per_unit
            # v1.51 — grade the PU foam BEFORE the per-row override is applied:
            # an explicit price someone typed is a decision, and a default must
            # never overwrite a decision.
            if foam_mult != 1.0 and pu_foam.is_pu_foam_row(row) and base_price is not None:
                base_price = base_price * foam_mult
            price = overrides.get(str(row.id), base_price)
            mult = section_mults_by_id.get(row.bom_section_id) if row.bom_section_id else None
            if mult is None:
                mult = section_mults_by_name.get(cat, 1.0)
            is_opt = section_optional_by_id.get(row.bom_section_id) if row.bom_section_id else None
            if is_opt is None:
                is_opt = section_optional_by_name.get(cat, False)
            if is_opt and _excluded_reason is None:
                sid = row.bom_section_id
                if sid is None or int(sid) not in optional_sections_enabled_set:
                    _excluded_reason = "Optional section not enabled"
                    _excluded_by = "optional_section"
            bom_items.append({
                "bom_id":             row.id,
                "material_name":      mat.name,
                "category_name":      cat,
                "bom_section_id":     row.bom_section_id,
                "section_is_optional": bool(is_opt),
                "formula_expression": formula_overrides.get(str(row.id), row.formula_expression),
                "waste_percentage":   row.waste_percentage,
                "price_per_unit":     price,
                "unit_of_measure":    mat.unit_of_measure,
                "material_code":      mat.sap_code or mat.material_code or "",
                "section_multiplier": mult,
                "skin_formula_id":     row.skin_formula_id,
                "skin_formula_name":   row.skin_formula.name if row.skin_formula else None,
                "skin_formula_region": row.skin_formula_region,
                "taping_block_id":     row.taping_block_id,
                "taping_block_name":   row.taping_block.name if row.taping_block else None,
                "floor_plate_id":      row.floor_plate_id,
                "floor_plate_name":    row.floor_plate.name if row.floor_plate else None,
                "mounting_cleat_id":   row.mounting_cleat_id,
                "mounting_cleat_name": row.mounting_cleat.name if row.mounting_cleat else None,
                "excluded":            _excluded_reason is not None,
                "excluded_reason":     _excluded_reason,
                "excluded_by":         _excluded_by,
            })
            continue

        if row.is_body_option and body_opt_sel:
            if not body_opt_sel.get(str(row.id), False):
                continue
        # v2: body-option masters are pure toggles, never cost-carrying line items.
        # The sections they own are what contributes cost. Drop the master rows
        # from the BOM items list so legacy "BODY OPTIONS" / DRD / SRD masters
        # don't appear in the BOM table or in the cost summary.
        if use_v2 and row.is_body_option:
            continue

        # ── Phase 3: configurator-v2 gating ─────────────────────────────────
        # Only runs for trailers explicitly opted in via the per-trailer flag.
        # Legacy trailers fall through to the DRD/SRD pre-filter below unchanged.
        if use_v2 and not row.is_body_option:
            sec = sections_by_id.get(row.bom_section_id) if row.bom_section_id else None
            if sec is not None:
                # 1) Unassigned tray — section is parked, exclude its items.
                if sec.archived_at is not None:
                    continue
                # 2) Top-level gate ownership — section's master must be selected.
                #    Resolve the stored FK to a local trailer master by name —
                #    sections are global and the FK can point off-trailer.
                if sec.body_option_master_id:
                    owner_id = _resolve_owning_master_id(sec.body_option_master_id)
                    # owner_id == None means the owning master has no local
                    # equivalent on this trailer → no gate to enforce, include.
                    if owner_id is not None and owner_id not in selected_master_row_ids:
                        continue
            # 3) Per-item bom_conditions JSON (include/exclude/always_exclude).
            #    When a condition fails, the item is "excluded" — we still pass
            #    it to the BOM as a struck-through line so the user can see
            #    what *would* render if they toggled the relevant flag.
            _excluded_reason = None
            _excluded_by = None
            if not _eval_bom_conditions(row.bom_conditions, selected_opt_names):
                _excluded_reason = _describe_failed_condition(row.bom_conditions, selected_opt_names)
                # v1.59.1 — WHY a line is out, as a machine field (the reason
                # text is for people). A failed condition wins over a user or
                # optional-section exclusion, exactly as the reason text does.
                _excluded_by = "condition"
        else:
            _excluded_reason = None
            _excluded_by = None

        # Section-level DRD/SRD pre-filter (runs BEFORE per-line gates) —
        # mirrors the same fix in calculator.js getBomWithSelectedOptions.
        # When a row lives in a "DRD …" or "SRD …" section, the section's
        # master toggle must be ON regardless of any per-line
        # body_option_linked. Workbook semantics require BOTH section
        # master AND per-line gates to be true; without this pre-filter,
        # an SRD-section line gated by a shared option (e.g. BAKERY BODY)
        # leaks into the BOM when DRD is selected.
        #
        # When configurator_v2 is on, this pre-filter is SKIPPED because the
        # new model's body_option_master_id gating is authoritative — running
        # both would double-filter and require the user to select two distinct
        # masters (legacy DRD + configurator-created DRD) for the same content.
        if not use_v2 and body_opt_sel and not row.is_body_option:
            sec_upper = (row.bom_section or "").upper()
            blocked_by_section = any(
                sec_upper.startswith(grp) and grp not in selected_opt_groups
                for grp in _DRDSR_GROUPS
            )
            if blocked_by_section:
                continue

        # Legacy per-item body_option_linked gate.
        # When configurator_v2 is on, the configurator's bom_conditions JSON is
        # the authoritative per-item rule and this legacy check would double-filter
        # (the legacy gate isn't visible in the configurator UI, so an item the
        # user marked as "always include" would still be hidden by a stale linked
        # value). Skip it for v2 trailers.
        if not use_v2 and (row.body_option_linked_id is not None or row.body_option_linked) and body_opt_sel:
            matched = False
            if row.body_option_linked_id is not None:
                matched = row.body_option_linked_id in selected_opt_material_ids
            if not matched and row.body_option_linked:
                matched = (row.body_option_linked in selected_opt_names
                           or row.body_option_linked in selected_opt_groups)
            if not matched:
                continue
        elif not use_v2 and body_opt_sel and not row.is_body_option:
            # Implicit section gate (kept for clarity — the pre-filter
            # above already handles this for rows without per-line link).
            # Skipped for v2 trailers — the new master-ownership check above
            # is authoritative.
            sec_upper = (row.bom_section or "").upper()
            _skip = False
            for grp in _DRDSR_GROUPS:
                if sec_upper.startswith(grp):
                    _skip = grp not in selected_opt_groups
                    break
            if _skip:
                continue
        cat = row.bom_section or (mat.category.name if mat.category else "Uncategorised")
        if excluded_categories and cat in excluded_categories:
            continue
        if row.skin_formula_id and row.skin_formula:
            region = row.skin_formula_region or "standard"
            base_price = _compute_skin_formula_cost(row.skin_formula, region)
        elif row.taping_block_id and row.taping_block:
            base_price = _compute_taping_block_cost(row.taping_block)
        elif row.floor_plate_id and row.floor_plate:
            base_price = _compute_floor_plate_cost(row.floor_plate)
        elif row.mounting_cleat_id and row.mounting_cleat:
            base_price = _compute_mounting_cleat_cost(row.mounting_cleat)
        elif row.unit_price_override is not None:
            base_price = row.unit_price_override
        else:
            base_price = mat.price_per_unit
        # v1.51 — see the matching block in the include_all_items path above.
        if foam_mult != 1.0 and pu_foam.is_pu_foam_row(row) and base_price is not None:
            base_price = base_price * foam_mult
        price = overrides.get(str(row.id), base_price)
        mult = section_mults_by_id.get(row.bom_section_id) if row.bom_section_id else None
        if mult is None:
            mult = section_mults_by_name.get(cat, 1.0)
        is_opt = section_optional_by_id.get(row.bom_section_id) if row.bom_section_id else None
        if is_opt is None:
            is_opt = section_optional_by_name.get(cat, False)
        # Honour the optional-section / per-row excludes coming from the
        # client (Costings 1 sends them for items in EXTRAS / OPTIONAL EXTRAS).
        # If a condition already excluded the row, keep that reason; otherwise
        # mark it as user-excluded so the row renders struck-through and the
        # cost engine zeroes its line_cost.
        if row.id in user_excluded_set and _excluded_reason is None:
            _excluded_reason = "Excluded by user"
            _excluded_by = "user"
        if is_opt and _excluded_reason is None:
            sid = row.bom_section_id
            if sid is None or int(sid) not in optional_sections_enabled_set:
                _excluded_reason = "Optional section not enabled"
                _excluded_by = "optional_section"
        bom_items.append({
            "bom_id":             row.id,
            "material_name":      mat.name,
            "category_name":      cat,
            "bom_section_id":     row.bom_section_id,
            "section_is_optional": bool(is_opt),
            "formula_expression": row.formula_expression,
            "waste_percentage":   row.waste_percentage,
            "price_per_unit":     price,
            "unit_of_measure":    mat.unit_of_measure,
            "material_code":      mat.sap_code or mat.material_code or "",
            "section_multiplier": mult,
            "skin_formula_id":     row.skin_formula_id,
            "skin_formula_name":   row.skin_formula.name if row.skin_formula else None,
            "skin_formula_region": row.skin_formula_region,
            "taping_block_id":     row.taping_block_id,
            "taping_block_name":   row.taping_block.name if row.taping_block else None,
            "floor_plate_id":      row.floor_plate_id,
            "floor_plate_name":    row.floor_plate.name if row.floor_plate else None,
            "mounting_cleat_id":   row.mounting_cleat_id,
            "mounting_cleat_name": row.mounting_cleat.name if row.mounting_cleat else None,
            # Soft-excluded items (v2 only): condition rule failed. The line
            # ships in the response so the UI can render it struck-through;
            # calculate_bom skips its cost math (qty / line_cost forced to 0).
            "excluded":            _excluded_reason is not None,
            "excluded_reason":     _excluded_reason,
            "excluded_by":         _excluded_by,
        })
    return bom_items


def _describe_failed_condition(raw_json, selected_opt_names: set[str]) -> str | None:
    """Produce a short human-readable reason a bom_conditions check returned
    False, for the "show hidden lines" tooltip on the costings page.

    Examples:
      "FRONT PU = Y"   (include rule, FRONT PU not selected)
      "[exclude] BAKERY = Y"
      "always excluded"
    """
    import json as _json
    if not raw_json:
        return None
    try:
        parsed = _json.loads(raw_json)
    except (ValueError, TypeError):
        return None
    mode = "include"
    items = []
    if isinstance(parsed, list):
        items = parsed
    elif isinstance(parsed, dict):
        m = (parsed.get("mode") or "include").lower()
        if m == "always_exclude":
            return "always excluded"
        if m == "exclude":
            mode = "exclude"
        items = parsed.get("all") or []
    if not items:
        return None
    for c in items:
        if not isinstance(c, dict):
            continue
        opt = c.get("option") or ""
        eq = (c.get("equals") or "Y").upper()
        is_on = opt in selected_opt_names
        # For include rules: fail when an opt expected Y is off, or expected N is on.
        # For exclude rules: fail when the matched conjunction is true (item excluded).
        if mode == "include":
            if (eq == "Y" and not is_on) or (eq == "N" and is_on):
                return f"{opt} = {eq}"
        else:  # exclude
            if (eq == "Y" and is_on) or (eq == "N" and not is_on):
                return f"[exclude] {opt} = {eq}"
    return None


def _apply_chassis_and_margin(result, body, db):
    chassis_sel = body.get("chassis") or {}
    if chassis_sel.get("enabled"):
        chassis = compute_chassis_cost(db, chassis_sel)
        result["chassis"] = chassis
        result["materials_total"] = result["grand_total"]
        result["grand_total"] = round(result["grand_total"] + chassis["subtotal"], 2)

    grand_total = float(result.get("grand_total", 0) or 0)

    profit_margin = float(body.get("profit_margin", 0) or 0)
    profit_amount = 0.0
    if profit_margin > 0:
        profit_amount = round(grand_total * profit_margin / 100, 2)
        result["profit_amount"] = profit_amount
        result["profit_margin"] = profit_margin

    with_margin = grand_total + profit_amount

    # Ratio is a divisor in (0, 1] (e.g. 0.95 = 95%). Selling price = with_margin / ratio.
    try:
        ratio_value = float(body.get("ratio_value")) if body.get("ratio_value") is not None else None
    except (TypeError, ValueError):
        ratio_value = None
    ratio_label = body.get("ratio_label") or None

    selling_price = with_margin
    ratio_amount = 0.0
    if ratio_value and 0 < ratio_value <= 1:
        selling_price = round(with_margin / ratio_value, 2)
        ratio_amount = round(selling_price - with_margin, 2)
        result["ratio_value"] = ratio_value
        result["ratio_label"] = ratio_label or f"{round(ratio_value * 100, 1)}%"
        result["ratio_amount"] = ratio_amount

    if profit_margin > 0 or ratio_amount > 0:
        result["selling_price"] = round(selling_price, 2)

    return result


def _apply_discount(result, body):
    """Apply an optional discount to the Total Cost (selling price). Sets
    discount_kind / discount_input / discount_amount and net_total on the result.
    A percent discount is clamped to 0–100; a flat amount is clamped to the total.
    net_total is ALWAYS set (= the final headline figure) so callers can read one
    field. No discount → kind/input NULL, discount_amount 0, net_total == total."""
    base = float(result.get("selling_price") or result.get("grand_total") or 0)
    kind = (body.get("discount_kind") or "").strip().lower()
    try:
        raw = float(body.get("discount_input") or 0)
    except (TypeError, ValueError):
        raw = 0.0
    discount_amount = 0.0
    if kind == "percent" and raw > 0:
        discount_amount = round(base * min(max(raw, 0.0), 100.0) / 100.0, 2)
    elif kind == "amount" and raw > 0:
        discount_amount = round(min(raw, base), 2)
    else:
        kind, raw = None, 0.0
    result["discount_kind"]   = kind
    result["discount_input"]  = raw if kind else None
    result["discount_amount"] = discount_amount
    result["net_total"]       = round(base - discount_amount, 2)
    return result


# ─── Free-hand lines + REPAIRS mode (v1.47 Lane C) ───────────────────────────

def _append_free_hand_lines(bom_items: list, body: dict,
                            optional_sections_enabled) -> list[dict]:
    """Append the costing's free-hand OPTIONAL EXTRAS lines to bom_items.

    Returns the normalised lines (for the input_state snapshot), or [] when the
    payload carries none — in which case bom_items is untouched and the result
    is byte-identical to a pre-v1.47 calculation.

    A line sitting in an OPTIONAL section that the user has not opted into is
    soft-excluded, exactly as _build_bom_items treats the real rows there.
    """
    lines = free_hand.parse_lines(body.get("free_hand_lines"))
    if not lines:
        return []
    snap = get_section_snapshot()
    enabled = {int(x) for x in (optional_sections_enabled or [])
               if str(x).strip().lstrip("-").isdigit()}
    bom_items.extend(free_hand.to_bom_items(
        lines,
        default_category="OPTIONAL EXTRAS",
        optional_section_ids=enabled,
        section_optional_by_id=snap.optional_by_id,
    ))
    return lines


def _repair_document_number(result: dict) -> str | None:
    """The R-series document number already on this costing, if any.

    Read from BOTH the result root and the input_state snapshot: the root is
    where a fresh save puts it, the snapshot is what survives an edit-replay.
    Whichever is present wins, so the number is issued exactly once per costing
    and never changes afterwards (D6: immutable once issued)."""
    if not isinstance(result, dict):
        return None
    return (result.get("repair_document_number")
            or (result.get("input_state") or {}).get("repair_document_number")
            or None)


def _calculate_repair(body: dict, db: Session, *,
                      require_type: bool = False,
                      frozen_lines: dict | None = None) -> tuple[dict, dict, list[dict]]:
    """Compute a REPAIRS costing — the v1.47 repair surface, which has no body
    behind it (no dimensions, no body options, no insulation, no BOM).

    The margin / ratio / discount maths is the SAME code the body path runs
    (_apply_chassis_and_margin, _apply_discount), so the header rail's
    MATERIALS → + MARGIN → ÷ RATIO = TOTAL → − DISCOUNT = NET agrees with the
    rest of the system by construction rather than by reimplementation.

    Returns (result, repair_fields, normalised_lines).
    """
    # require_type=False by default: a repair must PRICE as soon as it has a
    # line, so the header rail and the summary move while the user is still
    # filling the form. The type is enforced at save (api_approve passes True).
    fields = free_hand.repair_fields(body, require_type=require_type)
    # allow_total_only: the ICB repair quotation's real line grammar is a long
    # description with a LUMP-SUM total and no qty/price (addendum D3).
    # RT8 — `frozen_lines`: a saved repair's stock lines keep the price they were quoted at (edit at saved prices),
    # or, on a re-price, only the lines whose material is no longer in the list keep it (today has no price for them).
    lines = free_hand.parse_lines(body.get("repair_lines"), allow_stock=True,
                                  allow_total_only=True, db=db, frozen_lines=frozen_lines)
    if not lines:
        raise HTTPException(status_code=422,
                            detail="A repair quote needs at least one line — add a "
                                   "stock-list item or a free-hand line.")
    bom_items = free_hand.to_bom_items(lines, default_category=free_hand.REPAIR_SECTION)
    # No dimensions: build_geometry over {} gives zeros, which is honest for a
    # repair. The geometry block is KEPT so a repair result has the same SHAPE as
    # a body result — the summary panel and the document builders read it
    # directly, and a differently-shaped result would break them. cost_per_sqm is
    # zeroed rather than left as grand_total ÷ the "or 1" floor-area fallback,
    # which would print the whole repair as its own cost per m². The per-m² row
    # is hidden for repairs client-side.
    result = calculate_bom(bom_items, {}, {}, {}, {})
    result["cost_per_sqm"] = 0.0
    # A repair never carries a chassis, whatever a stale client sends.
    margin_body = {**body, "chassis": None}
    result = _apply_chassis_and_margin(result, margin_body, db)
    result = _apply_discount(result, margin_body)
    result["is_repair"]    = True
    result["repair_type"]  = fields["repair_type"]
    result["repair_scope"] = fields["repair_scope"]
    result["trailer_name"] = "REPAIRS"
    return result, fields, lines


# ─── Calculate ───────────────────────────────────────────────────────────────

@router.post("/api/calculate")
async def api_calculate(request: Request, db: Session = Depends(get_db)):
    import time as _time
    _stages: dict[str, float] = {}
    def _mark(stage: str, started: float) -> float:
        now = _time.monotonic()
        _stages[stage] = round((now - started) * 1000.0, 1)
        return now

    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    body = await request.json()
    trailer_id = body.get("trailer_type_id")

    # RT8 — a quote opened for Edit computes from its SAVED lines, never from the template (frozen mode). Ahead
    # of the repair branch: a frozen REPAIR keeps the stock prices it was quoted at.
    frozen_id = body.get("frozen_record_id")
    if frozen_id:
        result = _calculate_frozen(db, body, frozen_id)
        _stages["frozen"] = 1
        try:
            request.state.perf_extra = _stages
        except Exception:
            pass
        return JSONResponse(result)

    # REPAIRS mode (v1.47 Lane C) — no body, so no trailer, no BOM, no geometry.
    # Returns early on the same result shape the body path produces, so the
    # summary panel, previews and exports all read it unchanged.
    if free_hand.is_repair_mode(body):
        result, _fields, _lines = _calculate_repair(body, db)
        _stages["repair_lines"] = len(_lines)
        try:
            request.state.perf_extra = _stages
        except Exception:
            pass
        return JSONResponse(result)

    _t = _time.monotonic()
    # RT8 — a re-priced quote (after "Update to today's prices") reads the formula library and the global variables
    # from their tables, as the re-price preview and the save do: the three must agree to the cent.
    result = _compute_body_result(db, body, fresh=bool(body.get("repriced_from_record_id")), stages=_stages)
    result.pop("_today_bom_ids", None)
    _t = _mark("compute_ms", _t)

    # Serialize as a separate phase so we can tell whether a spike sits in
    # the handler logic or in JSON-dumping the result. Pre-encoding here also
    # lets GZipMiddleware compress a known-size bytes payload (slightly faster
    # than chunked-from-dict). Big freezer trailers can produce ~200 KB JSON.
    import json as _json
    _payload = _json.dumps(result, default=str).encode("utf-8")
    _mark("serialize_ms", _t)
    _stages["resp_bytes"] = len(_payload)

    # Surface the stage breakdown to the perf middleware so /admin/performance
    # can pinpoint where any future spike came from.
    try:
        request.state.perf_extra = _stages
    except Exception:
        pass
    return Response(content=_payload, media_type="application/json")


def _compute_body_result(db: Session, body: dict, *, fresh: bool = False, stages: dict | None = None) -> dict:
    """/api/calculate's BODY computation — today's template rows, today's prices — shared with the re-price preview
    (RT8). `fresh` reads the formula library and the global variables from their tables, as /api/approve does,
    instead of the 30 s per-worker cache: a re-price preview, the screen after Apply and the save it leads to must
    read the same way (RT8_RULING_1), so none of them uses the cache."""
    import time as _time
    _stages: dict = stages if stages is not None else {}
    def _mark(stage: str, started: float) -> float:
        now = _time.monotonic()
        _stages[stage] = round((now - started) * 1000.0, 1)
        return now

    trailer_id = body.get("trailer_type_id")
    _t = _time.monotonic()
    tt = db.query(TrailerType).filter_by(id=trailer_id).first()
    if not tt:
        raise HTTPException(status_code=404, detail="Trailer type not found")
    _t_tt = _time.monotonic()
    _stages["tt_query_ms"] = round((_t_tt - _t) * 1000.0, 1)

    bom_rows = (db.query(BillOfMaterial)
                .filter_by(trailer_type_id=trailer_id)
                .options(*_bom_load_options()).all())
    _t_q = _time.monotonic()
    _stages["bom_query_ms"]  = round((_t_q  - _t_tt) * 1000.0, 1)
    _stages["bom_row_count"] = len(bom_rows)

    section_order = get_section_snapshot().order
    def _sec_key(r):
        name = r.bom_section or (r.material.category.name if r.material and r.material.category else "")
        return (section_order.get(name, 99998), name.lower(), r.material.name.lower() if r.material else "")
    bom_rows.sort(key=_sec_key)
    _t = _mark("bom_load_ms", _t)

    overrides    = {str(k): float(v) for k, v in body.get("overrides", {}).items()}
    body_opt_sel = {str(k): bool(v) for k, v in body.get("body_option_selections", {}).items()}
    excluded_cats = body.get("excluded_categories") or []
    flag_overrides = {str(k): bool(v) for k, v in (body.get("flag_overrides") or {}).items()}
    include_all_items = bool(body.get("include_all_items"))
    user_excluded_bom_ids = body.get("user_excluded_bom_ids") or []
    optional_sections_enabled = body.get("optional_sections_enabled") or []
    insulation_foam = pu_foam.normalise(body.get("insulation_foam"))

    qty_ov, qty_why = qty_override.from_body(body)       # RT13 — 400 in plain words before anything is computed
    bom_items = _build_bom_items(bom_rows, body.get("dimensions", {}), overrides, body_opt_sel, db, excluded_cats, trailer=tt, flag_overrides=flag_overrides, include_all_items=include_all_items, user_excluded_bom_ids=user_excluded_bom_ids, optional_sections_enabled=optional_sections_enabled, formula_overrides=body.get("formula_overrides"), insulation_foam=insulation_foam)
    qty_override.apply(bom_items, qty_ov, qty_why)
    _append_free_hand_lines(bom_items, body, optional_sections_enabled)
    body_vars = _build_body_variables(bom_rows)
    _apply_body_variable_overrides(body_vars, body.get("body_variable_overrides"))
    _t = _mark("build_items_ms", _t)

    formula_lib = frozen_quote.active_library(db) if fresh else get_formula_lib()
    global_vars = frozen_quote.active_globals(db) if fresh else get_global_vars()
    result = calculate_bom(bom_items, body.get("dimensions", {}), body_vars, formula_lib, global_vars)
    _t = _mark("formula_eval_ms", _t)

    result = _apply_chassis_and_margin(result, body, db)
    result = _apply_discount(result, body)
    result["trailer_name"] = tt.name
    # RT6 — calculate WARNS: the family rule's breaches ride the result (the page shows them in red under the note,
    # each with a Remove). Never inside _build_bom_items: the audit probe is never guarded.
    result["rule_breaches"] = rule_guard.body_breaches(tt, bom_rows, body)
    # ... and, on a ruled body, the insulation choices the check cannot read (an admin warning; never passed silently)
    result["rule_unclassified"] = rule_guard.unclassified(tt, bom_rows)
    _attach_formula_debug(result, body_vars, formula_lib, global_vars)
    _t = _mark("chassis_margin_ms", _t)
    result["_today_bom_ids"] = {r.id for r in bom_rows}     # for the re-price comparison; stripped before serialising
    return result


# ─── RT8 — frozen mode: a re-opened quote is the saved quote ──────────────────

def _frozen_record(db: Session, record_id, *, require_capable: bool = True) -> tuple[CalculationRecord, dict]:
    """The pending costing a frozen calculation / save / re-price works from, with its stored result. 404 when it
    does not exist; 409 when it is deleted, not pending, or — for a FROZEN calculation or save — cannot be replayed
    from its saved copy. A re-price (`require_capable=False`) is open to every pending record: for one that cannot
    be frozen it is the only way to edit (ratified default 10)."""
    try:
        rid = int(record_id)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="frozen_record_id must be a costing id")
    rec = db.query(CalculationRecord).filter_by(id=rid).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Costing to edit was not found")
    if getattr(rec, "deleted_at", None) is not None:
        raise HTTPException(status_code=409, detail="That costing was deleted — restore it from the costings list first.")
    rec_status = rec.status or ("accepted" if rec.approved_at else "pending")
    if rec_status != "pending":
        raise HTTPException(status_code=409,
                            detail=f"Only pending costings can be edited — this one is '{rec_status}'.")
    data = frozen_quote.stored(rec)
    ok, why = frozen_quote.capability(rec, data)
    if not ok and require_capable:
        raise HTTPException(status_code=409, detail={
            "code": "frozen_not_capable",
            "message": f"This quote cannot be edited at its saved prices ({why}). "
                       "Click Update to today's prices to edit it; that saves as a new revision."})
    return rec, data


def _frozen_meta(rec: CalculationRecord, data: dict, library: str) -> dict:
    return {"record_id": rec.id, "quote_number": rec.quote_number,
            "version": int(data.get("version", 1) or 1), "saved_at": data.get("saved_at"), "library": library}


def _calculate_frozen(db: Session, body: dict, frozen_id) -> dict:
    """The frozen calculation: the saved lines at the user's inputs. Body costings replay their stored lines
    (services/frozen_quote); a repair re-runs its lines with its stock prices as quoted."""
    rec, data = _frozen_record(db, frozen_id)
    if rec.trailer_type_id is None:
        result, _fields, _lines = _calculate_repair(body, db, frozen_lines=frozen_quote.frozen_repair_lines(data))
        result["frozen"] = _frozen_meta(rec, data, "none")
        return result
    if int(body.get("trailer_type_id") or 0) != int(rec.trailer_type_id):
        raise HTTPException(status_code=409, detail="That costing is for a different body type — reopen it from the costings list.")
    try:
        result = frozen_quote.replay_body(db, rec, data, body)
    except FrozenError as e:
        raise HTTPException(status_code=409, detail={"code": e.code, "message": e.message})
    frozen_quote.strip_working_keys(result)
    result["trailer_name"] = data.get("trailer_name") or (rec.trailer_type.name if getattr(rec, "trailer_type", None) else None)
    # RT6 unchanged — the SAVED quote's breaches of the family's CURRENT rule show on the frozen screen (the page
    # lists them in red); the save refuses them and points to re-pricing, where Remove works
    result["rule_breaches"] = rule_guard.saved_breaches(db, rec)
    return result


def _check_screen(result: dict, screen) -> None:
    """Ratified default 5: a frozen or re-priced save stores exactly what the screen shows. The client sends the
    figures on screen; the server's own computation must match them to the cent, else nothing is saved."""
    if not isinstance(screen, dict) or screen.get("grand_total") is None:
        raise HTTPException(status_code=409, detail=frozen_quote.refusal("screen_missing"))
    for key in ("grand_total", "net_total"):
        if screen.get(key) is None:
            continue
        try:
            shown = float(screen[key])
        except (TypeError, ValueError):
            raise HTTPException(status_code=409, detail=frozen_quote.refusal("screen_missing"))
        ours = result.get(key)
        if ours is None:
            ours = result.get("selling_price") if key == "net_total" else 0
        if abs(shown - float(ours or 0)) > frozen_quote.CENT:
            label = "Net total" if key == "net_total" else "Materials cost"
            raise HTTPException(status_code=409, detail=frozen_quote.refusal(
                "frozen_mismatch", label=label, shown=round(float(shown), 2), saved=round(float(ours or 0), 2)))


def _repriced_block(rec0: CalculationRecord, data0: dict, result: dict, body: dict,
                    today_bom_ids: "set[int] | None") -> dict:
    """What a re-priced revision records about where it came from: the audit trail (ratified default 4)."""
    return {
        "from_record_id": rec0.id, "from_quote_number": rec0.quote_number,
        "from_version": int(data0.get("version", 1) or 1), "from_saved_at": data0.get("saved_at"),
        "repriced_at": frozen_quote.now_iso(),
        "comparison": frozen_quote.compare(data0, result, today_bom_ids=today_bom_ids,
                                           new_options=body.get("new_options")),
    }


@router.post("/api/calculations/{record_id}/reprice-preview")
async def api_reprice_preview(record_id: int, request: Request, db: Session = Depends(get_db)):
    """RT8 — "View changes" / "Update to today's prices": what re-pricing a saved pending quote at today's template
    and prices would change, line by line, per section and in total. Reads the formula library and the global
    variables from their tables (never the cache), exactly as the save that may follow. Nothing is written."""
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    body = await request.json()
    rec, data = _frozen_record(db, record_id, require_capable=False)
    if rec.trailer_type_id is None:
        frozen = frozen_quote.frozen_repair_lines(data)
        gone = frozen_quote.gone_material_lines(db, frozen)
        today, _fields, _lines = _calculate_repair(body, db, frozen_lines=gone)
        comparison = frozen_quote.compare(data, today, today_bom_ids=None)
        comparison["kept_saved_price"] = [str(ln.get("description") or "") for ln in gone.values()]
    else:
        if int(body.get("trailer_type_id") or 0) != int(rec.trailer_type_id):
            raise HTTPException(status_code=409, detail="That costing is for a different body type.")
        today = _compute_body_result(db, body, fresh=True)
        comparison = frozen_quote.compare(data, today, today_bom_ids=today.pop("_today_bom_ids", None),
                                          new_options=body.get("new_options"))
    return {"record_id": rec.id, "quote_number": rec.quote_number, "saved_at": data.get("saved_at"),
            "version": int(data.get("version", 1) or 1), "comparison": comparison}


# ─── Check duplicate ──────────────────────────────────────────────────────────

def _not_deleted():
    """v1.49 — the soft-delete filter, as one named thing.

    A deleted costing must not merely vanish from the board: it must stop taking
    part in anything the user cannot see. Duplicate detection is the sharp edge —
    without this, deleting a costing and saving a fresh one for the same customer
    and body is refused as a duplicate of a row that is no longer on screen, and
    there is no way for the user to work out why.
    """
    return CalculationRecord.deleted_at.is_(None)


def _same_quote_type_filter(is_repair_flag: bool):
    """Filter clause selecting calculations of the same quote type — Repair vs
    normal — so the two keep independent revision sequences. Legacy rows with a
    NULL is_repair are treated as normal."""
    if is_repair_flag:
        return CalculationRecord.is_repair == True   # noqa: E712
    return (CalculationRecord.is_repair == False) | (CalculationRecord.is_repair.is_(None))  # noqa: E712


@router.get("/api/check-duplicate")
async def check_duplicate(customer_id: int, trailer_type_id: int,
                          request: Request, db: Session = Depends(get_db),
                          is_repair: bool = False):
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    existing = (db.query(CalculationRecord)
                .filter(CalculationRecord.customer_id     == customer_id,
                        CalculationRecord.trailer_type_id == trailer_type_id,
                        _not_deleted(),
                        _same_quote_type_filter(is_repair))
                .order_by(CalculationRecord.created_at.desc()).all())
    if not existing:
        return JSONResponse({"has_duplicate": False, "count": 0, "quotes": [], "records": []})
    # RT10 (RULING_1 Q1) — grouped by QUOTE (the chain): each with its latest live revision and the REV the next
    # revision will get (max over the whole chain, deleted rows included, + 1 — what the save will issue). The modal's
    # revision button names the quote it revises; with several quotes the user picks one.
    chains = revisions.chain_info(db, existing)
    records_info, quotes = [], {}
    for rec in existing:
        c = chains[rec.id]
        records_info.append({
            "id": rec.id, "version": c["version"], "rev": c["rev"], "is_latest": c["is_latest"],
            "trailer": rec.trailer_type.name if rec.trailer_type else "—",
            "saved_at": rec.created_at.strftime("%Y-%m-%d %H:%M") if rec.created_at else "—",
            "quote_number": rec.quote_number,
            "label": revisions.staff_label(rec.quote_number, c["version"], rec.id),
        })
        key = rec.quote_number or f"#{rec.id}"
        q = quotes.setdefault(key, {"quote_number": rec.quote_number, "latest_id": c["latest_id"],
                                    "latest_rev": c["latest_rev"], "revision_count": c["revision_count"],
                                    "next_rev": revisions.rev_number(c["max_version"] + 1), "saved_at": None})
        if rec.id == c["latest_id"]:
            q["saved_at"] = records_info[-1]["saved_at"]
    return JSONResponse({
        "has_duplicate": True, "count": len(existing),
        "quotes": sorted(quotes.values(), key=lambda q: q["saved_at"] or "", reverse=True),
        "records": records_info,
    })


# ─── Approve / save ───────────────────────────────────────────────────────────

def _contact_snapshot(db: Session, customer_id, contact_id) -> dict:
    """Resolve the selected customer-contact into write-time SNAPSHOT fields (migration
    0035). The snapshot — not a live join — is what the quote's PDF Attention line and
    check emails show forever after: renaming or soft-deleting the contact later must not
    rewrite quote history (ADR 0016 deprecate-not-drop pattern). A contact that doesn't
    belong to the selected customer (or is inactive) can only reach here via a stale or
    hand-crafted payload, so fail loud with 422 rather than silently mis-attributing."""
    fields = {"contact_id": None, "contact_name": None, "contact_email": None,
              "contact_telephone": None, "contact_role": None}
    if not contact_id or not customer_id:
        return fields
    c = db.query(CustomerContact).filter_by(id=int(contact_id)).first()
    if c is None or c.customer_id != int(customer_id) or not c.is_active:
        raise HTTPException(
            status_code=422,
            detail="Selected contact does not belong to the selected customer "
                   "(or is inactive) — re-select the contact and save again.")
    fields.update({"contact_id": c.id, "contact_name": c.name, "contact_email": c.email,
                   "contact_telephone": c.telephone, "contact_role": c.role})
    return fields


def _end_user_snapshot(db: Session, customer_id, end_user_id) -> dict:
    """Twin of _contact_snapshot for the END USER (migration 0040, WO v1.47 lane B) — the
    company the body is actually FOR when ICB's customer is a reseller or middleman.

    Same discipline, same reasons: a write-time SNAPSHOT rather than a live join, so later
    edits to the end-user book never rewrite what a sent quote said; and a 422 rather than a
    silent mis-attribution when the end user doesn't belong to the selected customer (or is
    inactive), which only a stale or hand-crafted payload can produce.

    Fully optional — no end user selected means every column stays NULL and every downstream
    consumer renders exactly as it did before this WO."""
    fields = {"end_user_id": None, "end_user_company": None, "end_user_contact_name": None,
              "end_user_contact_email": None, "end_user_contact_telephone": None,
              "end_user_contact_role": None}
    if not end_user_id or not customer_id:
        return fields
    e = db.query(CustomerEndUser).filter_by(id=int(end_user_id)).first()
    if e is None or e.customer_id != int(customer_id) or not e.active:
        raise HTTPException(
            status_code=422,
            detail="Selected end user does not belong to the selected customer "
                   "(or is inactive) — re-select the end user and save again.")
    fields.update({"end_user_id": e.id, "end_user_company": e.company_name,
                   "end_user_contact_name": e.contact_name,
                   "end_user_contact_email": e.contact_email,
                   "end_user_contact_telephone": e.contact_telephone,
                   "end_user_contact_role": e.contact_role})
    return fields


def _repair_number_identity(result: dict, rec) -> dict:
    """The customer + vehicle registration a repair document number may embed.

    Read from the SAME places the quotation document reads them, so the number
    and the document can never disagree: the registration off `input_state`
    (it has never been a column) and the customer off the record's own FK.

    ⚠ Snapshot semantics, deliberately. The number is issued ONCE and is
    immutable after (D6), so these are the values as they stood at issue. If a
    customer is renamed or a registration corrected later, the already-issued
    number keeps the old text — the document it is printed on has already gone
    out. Anything else would mean re-issuing numbers, which is the one thing
    the R-series contract forbids.
    """
    state = (result or {}).get("input_state") or {}
    customer = getattr(rec, "customer", None)
    return {
        "customer": (getattr(customer, "name", "") or ""),
        "vehicle_registration": (state.get("vehicle_registration") or ""),
    }


@router.post("/api/approve")
async def api_approve(request: Request, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    body = await request.json()

    trailer_id     = body.get("trailer_type_id")
    dims           = body.get("dimensions", {})
    profit_margin  = float(body.get("profit_margin", 0))
    customer_id    = body.get("customer_id") or None
    # Contact person this quote is for-attention-of (nullable — resolved to a write-time
    # snapshot BEFORE the heavy BOM compute so a bad pairing 422s fast).
    contact_fields = _contact_snapshot(db, customer_id, body.get("contact_id") or None)
    # End user this body is FOR (nullable — same chokepoint, same transaction, resolved
    # here so a bad pairing 422s before the heavy BOM compute).
    end_user_fields = _end_user_snapshot(db, customer_id, body.get("end_user_id") or None)
    overrides      = {str(k): float(v) for k, v in body.get("overrides", {}).items()}
    override_reasons = {str(k): str(v).strip() for k, v in (body.get("override_reasons") or {}).items() if str(v).strip()}
    # RT13 — quantities set for this quote: refused in plain words (400) before anything is read for the save
    qty_ov, qty_why = qty_override.from_body(body)
    version_action = body.get("version_action")
    # RT10 — `next_version` and `reuse_quote_number` from the client are no longer read: the server numbers a revision
    # under the chain's row lock and a revision always keeps its quote's number (services/revisions).
    is_repair      = bool(body.get("is_repair"))
    # When set, this save is an EDIT of an existing PENDING costing rather than a
    # brand-new one. version_action == "overwrite" updates that record in place;
    # "new_version" saves a fresh revision (optionally reusing its quote number).
    edit_record_id = body.get("edit_record_id")

    # v1.52 capture-for-user — who this costing is FOR (calculations.sales_rep_user_id).
    # ABSENT when the page has no "Capture for" dropdown: every non-admin, Calculator 2.
    requested_rep = (body["sales_rep_user_id"] if "sales_rep_user_id" in body
                     else attribution.ABSENT)
    # A save that CREATES a record is gated here, ahead of the Replace path's delete and
    # the BOM compute, so a refused attribution can never leave half a save behind. An
    # overwrite is gated as soon as the record it overwrites is loaded — still before
    # anything on it (or a document number) is touched.
    is_overwrite = version_action == "overwrite" and bool(edit_record_id)
    new_rep = None if is_overwrite else attribution.plan_rep_change(
        db, user, requested_rep, creator_id=user.id, is_new=True)

    # ── RT8 — frozen mode and re-pricing: the gates, before anything is read for the save ──────────────────────
    # frozen_record_id: the quote is saved from its SAVED lines (Overwrite or New revision);
    # repriced_from_record_id: the quote was re-priced at today's template and prices → New revision ONLY, and the
    # revision records the comparison; `screen`: the figures the user sees, which the save must equal to the cent.
    frozen_id = body.get("frozen_record_id")
    repriced_from = body.get("repriced_from_record_id")
    screen = body.get("screen") if isinstance(body.get("screen"), dict) else None
    if frozen_id and repriced_from:
        raise HTTPException(status_code=409, detail="A save is either at saved prices or re-priced, not both.")
    if repriced_from and version_action != "new_version":
        raise HTTPException(status_code=409, detail=frozen_quote.refusal("repriced_new_revision_only"))
    if frozen_id:
        if not edit_record_id or str(edit_record_id) != str(frozen_id) or version_action not in ("overwrite", "new_version"):
            raise HTTPException(status_code=409, detail="A save at saved prices must overwrite that quote or save a new revision of it.")
    elif edit_record_id and version_action == "overwrite":
        raise HTTPException(status_code=409, detail=frozen_quote.refusal("overwrite_needs_saved_prices"))
    if (frozen_id or repriced_from) and screen is None:
        raise HTTPException(status_code=409, detail=frozen_quote.refusal("screen_missing"))
    frozen_meta = None          # rides the response, never the stored copy

    # ── REPAIRS mode (v1.47 Lane C) ───────────────────────────────────────────
    # A repair has no body, so none of the BOM / body-option / version machinery
    # below applies. It saves through the SAME record, quote-numbering and
    # contact-snapshot path as any costing, carrying the existing repair identity
    # (is_repair=True) so /schedule-repair, RepairPhasePanel and the purple
    # Repair pill all work untouched.
    if free_hand.is_repair_mode(body):
        frozen_lines = None
        rec0 = data0 = None
        if frozen_id or repriced_from:
            rec0, data0 = _frozen_record(db, frozen_id or repriced_from, require_capable=bool(frozen_id))
            # the v1.47 symmetry guard, before anything is computed: a repair save lands on a REPAIR
            if not (rec0.trailer_type_id is None and bool(getattr(rec0, "is_repair", False))):
                raise HTTPException(
                    status_code=409,
                    detail="That costing is not a repair — reopen it from the costings list and save it there.")
        if frozen_id:
            # RT8 — a saved repair's stock lines keep the price they were quoted at
            frozen_lines = frozen_quote.frozen_repair_lines(data0)
        elif repriced_from:
            # RT8 — re-priced at today's catalogue; only a line whose material is gone keeps its saved price
            frozen_lines = frozen_quote.gone_material_lines(db, frozen_quote.frozen_repair_lines(data0))
        result, repair_meta, repair_lines = _calculate_repair(body, db, require_type=True, frozen_lines=frozen_lines)
        if frozen_id or repriced_from:
            _check_screen(result, screen)
        result["saved_at"] = frozen_quote.now_iso()      # RT8 — every save, Overwrite included, stamps its date
        if repriced_from:
            result["repriced"] = _repriced_block(rec0, data0, result, body, today_bom_ids=None)
        if frozen_id:
            frozen_meta = _frozen_meta(rec0, data0, "none")
        result["input_state"] = {
            "is_repair":     True,
            "repair_type":   repair_meta["repair_type"],
            "repair_scope":  repair_meta["repair_scope"],
            "repair_lines":  free_hand.snapshot(repair_lines),
            # v1.50 P3 — the OPTIONAL "vehicle being repaired" block. Stored so
            # an edit re-offers "+ From body category" with the same body +
            # dims. Never trailer_type_id on the record: a repair stays a
            # repair (is_repair_mode keys on that absence).
            "repair_vehicle": free_hand.repair_vehicle_fields(body),
            # v1.47 Lane D (D8) — the quotation document's header fields, all
            # per-quote: vehicle registration, delivery address, the ICB contact
            # and phone, and the payment terms.
            "vehicle_registration": repair_meta["vehicle_registration"],
            # v1.51 — the caption printed above that value ("Veh reg nr:" by
            # default; "Store Sale", "Parts Supply", "Serial nr:" when the
            # repair is not vehicle work).
            "vehicle_reference_label": repair_meta["vehicle_reference_label"],
            "delivery_address":     repair_meta["delivery_address"],
            "icb_contact_name":     repair_meta["icb_contact_name"],
            "icb_contact_phone":    repair_meta["icb_contact_phone"],
            "payment_terms":        repair_meta["payment_terms"],
            "profit_margin": profit_margin,
            "ratio_value":   body.get("ratio_value"),
            "ratio_label":   body.get("ratio_label"),
            "ui_snapshot":   body.get("ui_snapshot"),
        }
        async with _approve_lock:
            if version_action == "overwrite" and edit_record_id:
                rec = db.query(CalculationRecord).filter_by(id=int(edit_record_id)).first()
                if not rec:
                    raise HTTPException(status_code=404, detail="Costing to edit was not found")
                rec_status = rec.status or ("accepted" if rec.approved_at else "pending")
                if rec_status != "pending":
                    raise HTTPException(
                        status_code=409,
                        detail=f"Only pending costings can be edited — this one is '{rec_status}'.",
                    )
                # A repair save must land on a REPAIR. Without this, a stale or
                # hand-crafted payload could overwrite a BODY costing's result_json
                # with a repair result while its trailer_type_id stayed set, leaving
                # a record that is neither one thing nor the other. (v1.45 lesson:
                # a save binds to the record on screen, verified server-side at
                # action time — and symmetrical states need symmetrical guards, so
                # the body path below carries the mirror of this.)
                if not (rec.trailer_type_id is None and bool(getattr(rec, "is_repair", False))):
                    raise HTTPException(
                        status_code=409,
                        detail="That costing is not a repair — reopen it from the "
                               "costings list and save it there.",
                    )
                rep = attribution.plan_rep_change(
                    db, user, requested_rep, creator_id=rec.user_id,
                    current_stored=rec.sales_rep_user_id, is_new=False)
                try:
                    _prev = json.loads(rec.result_json) if rec.result_json else {}
                except Exception:
                    _prev = {}
                result["version"] = int(_prev.get("version", 1) or 1)
                # v1.51 — the last-used PRINT MODE is a property of the quote,
                # so it survives an edit for the same reason the version and the
                # document number do: `result` is freshly computed and carries
                # none, and losing it would silently re-issue the next download
                # in a different shape from the one the customer was sent.
                _prev_mode = (_prev.get(quote_document.PRINT_MODE_KEY)
                              or (_prev.get("input_state") or {}).get(
                                  quote_document.PRINT_MODE_KEY))
                if _prev_mode:
                    result[quote_document.PRINT_MODE_KEY] =                         quote_document.normalize_print_mode(_prev_mode)
                # D6 — the R-series document number is IMMUTABLE once issued.
                # `result` is freshly computed and carries none, so an edit must
                # copy the original forward or the costing would silently get a
                # new document number (and burn one off the series) on every save.
                _prev_doc = _repair_document_number(_prev)
                if _prev_doc:
                    result["repair_document_number"] = _prev_doc
                    result["input_state"]["repair_document_number"] = _prev_doc
                else:
                    # v1.50 — a repair saved before the R-series existed (or one
                    # whose allocation failed and was logged) has nothing to copy
                    # forward. Issue its number NOW, on the same issued-once
                    # terms: presence is the guard, so this runs at most once per
                    # costing and the number never changes after. Its document
                    # prints a blank Document Number until then, which is the
                    # gap Lezette reported.
                    try:
                        _doc_no = allocate_series_number(
                            db, SERIES_REPAIR_DOC, user=user,
                            when=rec.created_at or datetime.now(timezone.utc),
                            **_repair_number_identity(result, rec))
                        result["repair_document_number"] = _doc_no
                        result["input_state"]["repair_document_number"] = _doc_no
                    except Exception:
                        logging.exception(
                            "repair document number allocation failed for record %s",
                            rec.id)
                rec.result_json = json.dumps(result)
                rec.dimensions_json = json.dumps({})
                rec.customer_id = customer_id
                for _k, _v in contact_fields.items():
                    setattr(rec, _k, _v)
                rec.sales_rep_user_id = rep.stored
                attribution.record_rep_change(db, rec, rep, user)
            else:
                # Every repair is an independent job — no revision/replace/duplicate
                # flow. Two repairs for one customer are two separate quotes, not a
                # revision pair, so the body path's duplicate guard is deliberately
                # not run here (it would key on customer + NULL trailer and trip on
                # the customer's second repair).
                result["version"] = 1
                rec = CalculationRecord(
                    trailer_type_id=None,
                    user_id=user.id,
                    sales_rep_user_id=new_rep.stored,
                    customer_id=customer_id,
                    dimensions_json=json.dumps({}),
                    result_json=json.dumps(result),
                    is_repair=True,
                    **contact_fields,
                )
                db.add(rec)
                db.flush()
                attribution.record_rep_change(db, rec, new_rep, user)
                try:
                    assign_quote_number(rec, db=db, user=user, trailer=None)
                except Exception:
                    logging.exception("assign_quote_number failed for repair record %s", rec.id)
                # v1.47 Lane D (D6) — the repair QUOTATION DOCUMENT carries its own
                # R-prefixed number from an independent series, so it never
                # perturbs the body-costing sequence. Issued ONCE and immutable:
                # allocate_series_number consumes a number on every call, so the
                # guard is the stored value, mirroring assign_quote_number's own
                # `if rec.quote_number` idempotency.
                try:
                    _doc_no = _repair_document_number(result)
                    if not _doc_no:
                        _doc_no = allocate_series_number(
                            db, SERIES_REPAIR_DOC, user=user,
                            when=rec.created_at or datetime.now(timezone.utc),
                            **_repair_number_identity(result, rec))
                        result["repair_document_number"] = _doc_no
                        result["input_state"]["repair_document_number"] = _doc_no
                        rec.result_json = json.dumps(result)
                        db.flush()
                except Exception:
                    logging.exception(
                        "repair document number allocation failed for record %s", rec.id)
            rec.discount_kind   = result.get("discount_kind")
            rec.discount_input  = result.get("discount_input")
            rec.discount_amount = result.get("discount_amount")
            rec.net_total       = result.get("net_total")
            db.commit()
            db.refresh(rec)
        result["record_id"]    = rec.id
        result["quote_number"] = rec.quote_number
        _cust = db.query(Customer).filter_by(id=customer_id).first() if customer_id else None
        result["customer_name"] = _cust.name if _cust else None
        result["contact_id"]    = rec.contact_id
        result["contact_name"]  = rec.contact_name
        result["sales_rep_user_id"]  = attribution.rep_user_id(rec)
        result["sales_rep_username"] = attribution.rep_username(rec, None)
        return JSONResponse(result)

    tt = db.query(TrailerType).filter_by(id=trailer_id).first()
    if not tt:
        raise HTTPException(status_code=404, detail="Trailer type not found")

    bom_rows = (db.query(BillOfMaterial)
                .filter_by(trailer_type_id=trailer_id)
                .options(*_bom_load_options())
                .order_by(BillOfMaterial.sort_order).all())
    section_order = {s.name: s.sort_order for s in db.query(BOMSection).all()}
    def _sec_key(r):
        name = r.bom_section or (r.material.category.name if r.material and r.material.category else "")
        return (section_order.get(name, 99998), name.lower(), r.material.name.lower() if r.material else "")
    bom_rows.sort(key=_sec_key)

    if frozen_id:
        # ── RT8 — a save at SAVED prices: the stored lines, replayed (services/frozen_quote) ───────────────────
        rec0, data0 = _frozen_record(db, frozen_id)
        if rec0.trailer_type_id is None and bool(getattr(rec0, "is_repair", False)):
            # the v1.47 mirror guard, before anything is computed: a body save never lands on a REPAIR
            raise HTTPException(status_code=409,
                                detail="That costing is a repair — reopen it from the costings list and save it there.")
        if rec0.trailer_type_id is None or int(rec0.trailer_type_id) != int(trailer_id):
            raise HTTPException(status_code=409, detail="That costing is for a different body type — reopen it from the costings list.")
        # RT6 unchanged: a frozen save of a quote that breaks the family's insulation rule is still refused. The
        # saved quote's own choices are judged, as Accept judges them; the way out is re-pricing.
        _breaches = rule_guard.saved_breaches(db, rec0)
        if _breaches:
            raise HTTPException(status_code=409, detail=rule_guard.refusal(
                _breaches, "This quote",
                "Click Update to today's prices, remove it there, and save as a new revision."))
        try:
            result = frozen_quote.replay_body(db, rec0, data0, body)
        except FrozenError as e:
            raise HTTPException(status_code=409, detail={"code": e.code, "message": e.message})
        _check_screen(result, screen)
        frozen_meta = result.pop("frozen", None)
        result["input_state"] = frozen_quote.frozen_input_state(data0, body, result, overrides, override_reasons)
        saved_names = {str(it.get("bom_id")): it.get("material") for it in (data0.get("items") or [])
                       if isinstance(it, dict) and it.get("bom_id") is not None}
        saved_updated = {str(it.get("bom_id")): it.get("last_updated") for it in (data0.get("items") or [])
                         if isinstance(it, dict) and it.get("bom_id") is not None}
        for item in result["items"]:
            if item.get("free_hand"):
                continue
            item["last_updated"] = saved_updated.get(str(item.get("bom_id")))
        _ov = result["input_state"]["overrides"]
        _rs = result["input_state"]["override_reasons"]
        result["overrides_by_bom"]  = {k: v for k, v in _ov.items() if k in saved_names}
        result["overrides_by_name"] = {saved_names[k]: v for k, v in _ov.items() if k in saved_names}
        result["override_reasons_by_bom"]  = {k: r for k, r in _rs.items() if k in saved_names}
        result["override_reasons_by_name"] = {saved_names[k]: r for k, r in _rs.items() if k in saved_names}
        # RT13 — the quantities the replay costed (the payload's; the saved ones for a page older than RT13), keyed by
        # the saved lines; a quantity the user reverted is dropped from the carried-over input_state too
        _qo, _qw = qty_override.for_replay(body, data0)
        qty_override.store(result, result["input_state"], _qo, _qw,
                           {k: v for k, v in saved_names.items() if v is not None})
        # the three keys every save from v1.62.0 stores — carried, never refreshed, on a frozen save
        if data0.get("pu_foam_4g_factor") is not None:
            result["pu_foam_4g_factor"] = data0.get("pu_foam_4g_factor")
        if isinstance(data0.get("formula_library"), dict):
            result["formula_library"] = data0["formula_library"]
        elif (frozen_meta or {}).get("library") == "none":
            result["formula_library"] = frozen_quote.active_library(db)   # no saved line references the library
    else:
        # RT6 — approve REFUSES a breach of the family's insulation rule: one chokepoint for every body save (new,
        # revision, save-as-new, Replace, overwrite, capture-for, copy, recall, Calculator 2). It runs before anything is
        # written — ahead of the Replace path's delete and the overwrite. No override, for any role (RT6 default 4).
        _breaches = rule_guard.body_breaches(tt, bom_rows, body)
        if _breaches:
            raise HTTPException(status_code=409, detail=rule_guard.refusal(
                _breaches, "This quote", "Remove it, then save again."))

        body_opt_sel  = {str(k): bool(v) for k, v in body.get("body_option_selections", {}).items()}
        excluded_cats = body.get("excluded_categories") or []
        flag_overrides = {str(k): bool(v) for k, v in (body.get("flag_overrides") or {}).items()}
        include_all_items = bool(body.get("include_all_items"))
        user_excluded_bom_ids = body.get("user_excluded_bom_ids") or []
        optional_sections_enabled = body.get("optional_sections_enabled") or []
        insulation_foam = pu_foam.normalise(body.get("insulation_foam"))
        bom_items = _build_bom_items(bom_rows, dims, overrides, body_opt_sel, db, excluded_cats, trailer=tt, flag_overrides=flag_overrides, include_all_items=include_all_items, user_excluded_bom_ids=user_excluded_bom_ids, optional_sections_enabled=optional_sections_enabled, formula_overrides=body.get("formula_overrides"), insulation_foam=insulation_foam)
        qty_override.apply(bom_items, qty_ov, qty_why)
        free_hand_lines = _append_free_hand_lines(bom_items, body, optional_sections_enabled)
        body_vars = _build_body_variables(bom_rows)
        _apply_body_variable_overrides(body_vars, body.get("body_variable_overrides"))
        formula_lib = frozen_quote.active_library(db)
        global_vars = frozen_quote.active_globals(db)
        result = calculate_bom(bom_items, dims, body_vars, formula_lib, global_vars)
        _attach_formula_debug(result, body_vars, formula_lib, global_vars)
        result = _apply_chassis_and_margin(result, body, db)
        result = _apply_discount(result, body)
        if repriced_from:
            # RT8 — the re-priced revision: equals the screen to the cent, and records what changed
            rec0, data0 = _frozen_record(db, repriced_from, require_capable=False)
            if rec0.trailer_type_id is None and bool(getattr(rec0, "is_repair", False)):
                raise HTTPException(status_code=409,
                                    detail="That costing is a repair — reopen it from the costings list and save it there.")
            if rec0.trailer_type_id is None or int(rec0.trailer_type_id) != int(trailer_id):
                raise HTTPException(status_code=409, detail="That costing is for a different body type.")
            _check_screen(result, screen)
            result["repriced"] = _repriced_block(rec0, data0, result, body, today_bom_ids={r.id for r in bom_rows})
        # RT8 — the three keys that let a later edit stay at saved prices whatever moves in the meantime
        result["pu_foam_4g_factor"] = pu_foam.get_4g_factor(db)
        result["formula_library"] = formula_lib

        mat_updated = {row.material.name: (row.material.last_updated.isoformat()
                       if row.material.last_updated else None) for row in bom_rows}
        for item in result["items"]:
            # A free-hand line has no material behind it — never stamp it with a
            # catalogue date just because its description happens to match a name.
            if item.get("free_hand"):
                continue
            item["last_updated"] = mat_updated.get(item["material"])

        bom_id_to_name = {str(row.id): row.material.name for row in bom_rows}
        result["overrides_by_bom"]  = {k: v for k, v in overrides.items() if k in bom_id_to_name}
        result["overrides_by_name"] = {bom_id_to_name[k]: v for k, v in overrides.items() if k in bom_id_to_name}
        result["override_reasons_by_bom"]  = {k: r for k, r in override_reasons.items() if k in bom_id_to_name}
        result["override_reasons_by_name"] = {bom_id_to_name[k]: r for k, r in override_reasons.items() if k in bom_id_to_name}

        # Snapshot the raw input selections so a later EDIT can faithfully re-hydrate
        # the calculator (body options, optional sections, exclusions, overrides).
        # Stored inside result_json — additive and backward compatible (old records
        # simply lack the key and fall back to recomputed defaults on edit).
        result["input_state"] = {
            "overrides":                 overrides,
            "override_reasons":          override_reasons,
            "body_option_selections":    body_opt_sel,
            # v1.51 — the PU foam grade this quote was priced at. A record saved
            # before this lane has no key here and reads as 32D (the default), which
            # is exactly what those quotes were priced at.
            "insulation_foam":           insulation_foam,
            "excluded_categories":       excluded_cats,
            "flag_overrides":            flag_overrides,
            "user_excluded_bom_ids":     user_excluded_bom_ids,
            "optional_sections_enabled": optional_sections_enabled,
            # v1.47 — free-hand OPTIONAL EXTRAS live ON THE COSTING and nowhere else.
            # They ride the snapshot so an edit re-hydrates them; nothing is ever
            # written to the materials master. Note this key is invisible to the
            # validated-reference fingerprint (canonical_config picks named keys only),
            # which is the ratified behaviour: extras are not part of identity, so a
            # free-hand extra's cost surfaces as DRIFT rather than as "no match".
            "free_hand_lines":           free_hand.snapshot(free_hand_lines),
            "profit_margin":             profit_margin,
            "is_repair":                 is_repair,
            "ratio_value":               body.get("ratio_value"),
            "ratio_label":               body.get("ratio_label"),
            "chassis":                   body.get("chassis"),
            # Complete client-side UI snapshot (body options, DRD/SRD, configurator
            # draft states, optional sections, full price overrides, chassis, body
            # variable values). Lets an edit re-hydrate the calculator exactly so the
            # recomputed total balances with the saved quote. Opaque to the backend.
            "ui_snapshot":               body.get("ui_snapshot"),
        }
        # RT13 — the quantities set for this quote (only when it has one: a quote without any is stored as before)
        qty_override.store(result, result["input_state"], qty_ov, qty_why, bom_id_to_name)
    result["saved_at"] = frozen_quote.now_iso()      # RT8 — every save, Overwrite included, stamps its date

    async with _approve_lock:
        # ── EDIT: overwrite an existing PENDING costing in place ──────────────
        # Keeps the record's id, quote number, revision and creation time; only
        # the recomputed result + dimensions are replaced. Guarded so a stale
        # page cannot overwrite a quote that has since been accepted/declined.
        if version_action == "overwrite" and edit_record_id:
            rec = db.query(CalculationRecord).filter_by(id=int(edit_record_id)).first()
            if not rec:
                raise HTTPException(status_code=404, detail="Costing to edit was not found")
            rec_status = rec.status or ("accepted" if rec.approved_at else "pending")
            if rec_status != "pending":
                raise HTTPException(
                    status_code=409,
                    detail=f"Only pending costings can be edited — this one is '{rec_status}'.",
                )
            # v1.47 — the mirror of the repair path's guard above: a BODY save must
            # not land on a trailer-less REPAIR, which would leave a record with a
            # body result_json and no trailer behind it.
            if rec.trailer_type_id is None and bool(getattr(rec, "is_repair", False)):
                raise HTTPException(
                    status_code=409,
                    detail="That costing is a repair — reopen it from the costings "
                           "list and save it there.",
                )
            rep = attribution.plan_rep_change(
                db, user, requested_rep, creator_id=rec.user_id,
                current_stored=rec.sales_rep_user_id, is_new=False)
            try:
                _prev = json.loads(rec.result_json) if rec.result_json else {}
            except Exception:
                _prev = {}
            result["version"]   = int(_prev.get("version", 1) or 1)
            result["is_repair"] = is_repair
            rec.dimensions_json = json.dumps(dims)
            rec.result_json     = json.dumps(result)
            rec.is_repair       = is_repair
            rec.customer_id     = customer_id
            for _k, _v in contact_fields.items():
                setattr(rec, _k, _v)
            for _k, _v in end_user_fields.items():
                setattr(rec, _k, _v)
            rec.sales_rep_user_id = rep.stored
            attribution.record_rep_change(db, rec, rep, user)
            rec.discount_kind   = result.get("discount_kind")
            rec.discount_input  = result.get("discount_input")
            rec.discount_amount = result.get("discount_amount")
            rec.net_total       = result.get("net_total")
            db.commit()
            db.refresh(rec)
            result["record_id"]     = rec.id
            result["quote_number"]  = rec.quote_number
            result["trailer_name"]  = tt.name
            _cust = db.query(Customer).filter_by(id=customer_id).first() if customer_id else None
            result["customer_name"] = _cust.name if _cust else None
            result["contact_id"]    = rec.contact_id
            result["contact_name"]  = rec.contact_name
            result["end_user_id"]      = rec.end_user_id
            result["end_user_company"] = rec.end_user_company
            result["sales_rep_user_id"]  = attribution.rep_user_id(rec)
            result["sales_rep_username"] = attribution.rep_username(rec, None)
            if frozen_meta:
                result["frozen"] = frozen_meta
            return JSONResponse(result)

        if customer_id and version_action is None:
            fresh_count = db.query(CalculationRecord).filter(
                CalculationRecord.customer_id     == customer_id,
                CalculationRecord.trailer_type_id == trailer_id,
                _not_deleted(),
                _same_quote_type_filter(is_repair),
            ).count()
            if fresh_count > 0:
                raise HTTPException(
                    status_code=409,
                    detail="A costing for this customer and trailer was saved just before yours. "
                           "Please go back and choose 'Save as new costing', 'Save as Revision' "
                           "or 'Replace'."
                )

        revision_qn = None
        if customer_id and version_action == "replace":
            # RT10 (RULING_1, G1) — Replace is a SOFT delete, like every other delete: the replaced costings go to the
            # Deleted pill, restorable, and stay in their chain (their numbers are never issued again). It used to be
            # a hard delete, which cascaded validated references away and could orphan a production job (no FK —
            # costing_delete_blockers). A costing that is scheduled is not replaced: nothing changes, and the refusal
            # names it. Committed with the new costing, in one transaction.
            doomed = db.query(CalculationRecord).filter(
                CalculationRecord.customer_id     == customer_id,
                CalculationRecord.trailer_type_id == trailer_id,
                _not_deleted(),
                _same_quote_type_filter(is_repair),
            ).order_by(CalculationRecord.created_at).all()
            stuck = [(r, costing_delete_blockers(db, r.id)) for r in doomed]
            stuck = [(r, b) for r, b in stuck if b]
            if stuck:
                raise HTTPException(status_code=409, detail=(
                    "Replace was refused, so nothing changed: "
                    + "; ".join(f"{revisions.staff_label(r.quote_number, revisions.version_of(r.result_json), r.id)} "
                                f"has {' and '.join(b)}" for r, b in stuck)
                    + ". Save it as a new costing or a revision instead."))
            _now = datetime.now(timezone.utc)
            for r in doomed:
                r.deleted_at = _now
                r.deleted_by = getattr(user, "username", None)
            db.flush()
            result["version"] = 1
        elif version_action == "new_version":
            # RT10 (RULING_1 Q1) — the quote number IS the chain: a revision always keeps the number of the quote it
            # revises (server-enforced: the old "Reuse quote number" box is gone), and its version is decided HERE,
            # under the chain's row lock — max over the whole chain, deleted rows included, + 1. The client's
            # next_version is ignored (22 Oct: three saves from REV 0 each sent 2 and wrote 2, 2, 2).
            parent = None
            if edit_record_id:
                parent = db.query(CalculationRecord).filter_by(id=int(edit_record_id)).first()
            elif body.get("revision_of_record_id"):
                parent = db.query(CalculationRecord).filter_by(id=int(body["revision_of_record_id"])).first()
                if parent is not None and (parent.customer_id != (int(customer_id) if customer_id else None)
                                           or parent.trailer_type_id != trailer_id
                                           or bool(parent.is_repair) != bool(is_repair)):
                    raise HTTPException(status_code=409, detail=(
                        "That quote is for another customer or body type — choose one of this customer's quotes for "
                        "this body, or save it as a new costing."))
            if parent is None or parent.deleted_at is not None:
                raise HTTPException(status_code=409, detail=(
                    "A revision needs the quote it revises — choose the quote in the list, or save it as a new costing."))
            if parent.quote_number:
                revision_qn = parent.quote_number
                result["version"] = revisions.next_version(db, revision_qn)
            else:
                result["version"] = revisions.version_of(parent.result_json) + 1   # a numberless legacy row
        elif version_action == "save_as_new":
            # Nadie WO (16 Jul): an INDEPENDENT new costing for the same customer +
            # body type — not a revision, not a replacement. Nothing is deleted,
            # nothing is linked, the reuse path above stays "new_version"-only, and
            # assign_quote_number below allocates the next number off the running
            # counter. The None-only race guard is deliberately skipped: the user
            # explicitly chose this outcome on the duplicate modal.
            result["version"] = 1
        else:
            result["version"] = 1

        result["is_repair"] = is_repair
        rec = CalculationRecord(
            trailer_type_id=trailer_id,
            user_id=user.id,
            sales_rep_user_id=new_rep.stored,
            customer_id=customer_id,
            dimensions_json=json.dumps(dims),
            result_json=json.dumps(result),
            is_repair=is_repair,
            discount_kind=result.get("discount_kind"),
            discount_input=result.get("discount_input"),
            discount_amount=result.get("discount_amount"),
            net_total=result.get("net_total"),
            **contact_fields,
            **end_user_fields,
        )
        db.add(rec)
        db.flush()
        attribution.record_rep_change(db, rec, new_rep, user)
        if revision_qn:
            # RT10 — the revision carries the number of the quote it revises (the chain). assign_quote_number below
            # is idempotent: it returns early when rec.quote_number is set, so the global counter does not advance.
            rec.quote_number = revision_qn
            db.flush()
        try:
            assign_quote_number(rec, db=db, user=user, trailer=tt)
        except Exception:
            logging.exception("assign_quote_number failed for record %s", rec.id)
        db.commit()
        db.refresh(rec)

    result["record_id"]    = rec.id
    result["quote_number"] = rec.quote_number
    result["trailer_name"] = tt.name
    customer = db.query(Customer).filter_by(id=customer_id).first() if customer_id else None
    result["customer_name"] = customer.name if customer else None
    result["contact_id"]   = rec.contact_id
    result["contact_name"] = rec.contact_name
    result["end_user_id"]      = rec.end_user_id
    result["end_user_company"] = rec.end_user_company
    result["sales_rep_user_id"]  = attribution.rep_user_id(rec)
    result["sales_rep_username"] = attribution.rep_username(rec, None)
    if frozen_meta:
        result["frozen"] = frozen_meta
    return JSONResponse(result)


# ─── Results page ─────────────────────────────────────────────────────────────

@router.get("/results/{record_id}", response_class=HTMLResponse)
async def results_page(record_id: int, request: Request, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        return RedirectResponse(url="/login")
    rec = db.query(CalculationRecord).filter_by(id=record_id).first()
    if not rec:
        raise HTTPException(status_code=404)
    dims   = json.loads(rec.dimensions_json)
    result = json.loads(rec.result_json)
    # v1.54 — the calculator's line order (services/bom_order), before the strip.
    result = order_result_items(db, result, rec.trailer_type_id)
    result = strip_excluded_items(result)  # report shows only selected items
    tt     = db.query(TrailerType).filter_by(id=rec.trailer_type_id).first()

    overrides_by_name        = result.get("overrides_by_name", {})
    override_reasons_by_name = result.get("override_reasons_by_name", {}) or {}
    result_version           = result.get("version", 1)
    now_utc = datetime.now(timezone.utc)
    cutoff  = now_utc - timedelta(days=7)
    outdated_cutoff = now_utc - timedelta(days=90)

    recently_updated: dict = {}
    outdated_prices:  dict = {}
    for item in result.get("items", []):
        lu = item.get("last_updated")
        if lu and item["material"] not in overrides_by_name:
            try:
                lu_dt = datetime.fromisoformat(lu)
                if lu_dt.tzinfo is None:
                    lu_dt = lu_dt.replace(tzinfo=timezone.utc)
                dfmt = "%#d %b %Y" if platform.system() == "Windows" else "%-d %b %Y"
                if lu_dt >= cutoff:
                    recently_updated[item["material"]] = "Price updated " + lu_dt.strftime(dfmt)
                elif lu_dt < outdated_cutoff:
                    outdated_prices[item["material"]] = "Outdated price from " + lu_dt.strftime(dfmt)
            except Exception:
                pass

    report_template = resolve_report_template(tt)
    # ?skin=mes → the thin MES-skin wrapper (results_mes.html, theme-mes.css overlay) so the MES
    # shell can iframe this page in-app (View button, 3 Jul — the user was stranded on the legacy
    # page with no MES nav). No param → the live template, bit-for-bit pristine (WO v4.7 constraint).
    _tmpl = "results_mes.html" if request.query_params.get("skin") == "mes" else "results.html"
    from ..services.document_context import RATIO_OPTIONS
    return templates.TemplateResponse(_tmpl, {
        "request": request, "user": user,
        "record": rec, "dims": dims, "result": result,
        "result_items": result.get("items", []),
        "trailer": tt,
        # v1.44 R3 — the export options dialog's ratio checkbox list (canonical
        # single source; the calculator selects are parity-tested against it).
        "ratio_options": RATIO_OPTIONS,
        "overrides_by_name":        overrides_by_name,
        "override_reasons_by_name": override_reasons_by_name,
        # RT13 — how many shown lines carry a quantity set for this quote (the line's own qty_override)
        "qty_override_count": sum(1 for it in result.get("items", [])
                                  if isinstance(it, dict) and it.get("qty_override") is not None),
        "recently_updated":  recently_updated,
        "outdated_prices":   outdated_prices,
        "result_version":    result_version,
        # RT10 — the staff label (N10022/10/2026 · REV 1, REV 0 included) and the chain (Latest / the latest's REV)
        "rev_staff_label":   revisions.staff_label(rec.quote_number, result_version, rec.id),
        "rev_chain":         revisions.chain_info(db, [rec])[rec.id],
        "report_template":   report_template,
        # RT10_RULING_2 — Generate Quote is offered only where the letterhead render can work (else the SAP line)
        "letterhead_quote_available": letterhead_quote_available(),
        # v1.48 — a REPAIRS costing has no trailer type, so resolve_report_template
        # finds nothing and Generate Quote sat greyed out behind "no PDF quote
        # template has been configured for this body type". It DOES have a quote
        # document, just not a ReportTemplate one, so the button points at the
        # R-series quotation instead of being disabled.
        "repair_quote": has_repair_quote_document(rec),
        # v1.50 — shown beside the quote number so the R-number the quotation
        # prints is visible without downloading the PDF (Lezette, 22 Aug).
        "repair_document_number": _repair_document_number(result),
        # v1.51 — the print mode this quote was last downloaded in, so the
        # page's own chooser opens on the document that was sent.
        "repair_quote_print_mode": quote_document.stored_print_mode(result),
    })


# ─── Calculations list ────────────────────────────────────────────────────────

def _dim_m(value) -> "float | None":
    """One entered body parameter, in metres — None when there is none to show.

    A repair carries `dimensions_json = {}`, and legacy rows can carry a blank, so the
    absent case is normal rather than an error: the costing page simply omits the line.
    """
    try:
        metres = float(value)
    except (TypeError, ValueError):
        return None
    return metres if metres > 0 else None


@router.get("/api/calculations")
async def api_list_calculations(
    request: Request, db: Session = Depends(get_db),
    filter: str = "all", limit: int = 20
):
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    q = db.query(CalculationRecord)
    # v1.49 — soft-deleted costings are OFF the board unless explicitly asked for.
    # This is the default on every other filter too, so a deleted costing cannot
    # reappear via "week", "repair", a status chip or anything else; only the
    # "Deleted" pill shows them, and only them.
    if filter == "deleted":
        q = q.filter(CalculationRecord.deleted_at.isnot(None))
    else:
        q = q.filter(CalculationRecord.deleted_at.is_(None))
    now_utc = datetime.now(timezone.utc)
    if filter == "week":
        q = q.filter(CalculationRecord.created_at >= now_utc - timedelta(days=7))
    elif filter == "month":
        q = q.filter(CalculationRecord.created_at >= now_utc - timedelta(days=30))
    elif filter == "approved":
        q = q.filter(CalculationRecord.approved_at.isnot(None))
    elif filter == "pending":
        q = q.filter((CalculationRecord.status == "pending") | (CalculationRecord.status.is_(None)))
    elif filter == "accepted":
        q = q.filter(CalculationRecord.status == "accepted")
    elif filter == "declined":
        q = q.filter(CalculationRecord.status == "declined")
    elif filter == "repair":
        q = q.filter(_same_quote_type_filter(True))
    records = q.order_by(CalculationRecord.created_at.desc()).limit(limit).all()
    full_access = user_can(user, "bom.view_full_cost", db)
    # RT10 — each row's REV and its chain (revision_count, latest, is_latest): computed once for the page (the rows
    # above + at most one query for chain members outside it), never per row.
    chains = revisions.chain_info(db, records)
    result = []
    for r in records:
        rd = {}
        if r.result_json:
            try: rd = json.loads(r.result_json)
            except Exception: pass
        # v1.44 R6 — the entered length rides along so every body-type display
        # can append "({length} m)" (dashboard rows, detail card, doc headers).
        # v1.56 (Michael, 16 Sep) — width and height ride along with it, so the costing
        # page can show the parameters the body was priced at, not only its type.
        _len = _wid = _hgt = None
        if r.dimensions_json:
            try:
                _dims = json.loads(r.dimensions_json)
                _len, _wid, _hgt = _dims.get("length"), _dims.get("width"), _dims.get("height")
            except Exception:
                pass
        # Headline total = net (after discount). Prefer the column, then result_json,
        # then fall back to the pre-discount selling price / grand total for legacy rows.
        _net = r.net_total if getattr(r, "net_total", None) is not None else rd.get("net_total")
        grand_total = float(_net if _net is not None else (rd.get("selling_price") or rd.get("grand_total") or 0))
        raw_status = (getattr(r, "status", None) or ("accepted" if r.approved_at else "pending"))
        # MES status mapping (Addendum v1.2.1): translate the internal lower-case
        # status to the labels the MES React mockup uses on its Costings Dashboard.
        # A Repair quote reads as "Repair" once it has been accepted; until then it
        # follows the normal status flow with an additional Repair badge in the UI.
        #
        # v1.49 — 'planning' is NO LONGER swallowed by that override. The Planning
        # board drops any costing whose status is not exactly 'Planning'
        # (PlanningBoard.tsx), so while a scheduled repair reported "Repair" it
        # could never appear there however correct the rest of the chain was. The
        # Repair badge is driven by quote_type, not by this field, so nothing
        # loses its badge — a scheduled repair simply now reads as what it is.
        if bool(getattr(r, "is_repair", False)) and raw_status in ("accepted", "pre_job_sent", "pre_job_confirmed"):
            mes_status = "Repair"
        else:
            mes_status = {
                "pending":           "Pending",
                "accepted":          "Accepted",
                "pre_job_sent":      "Pre-Job Sent",
                "pre_job_confirmed": "Pre-Job Confirmed",
                "planning":          "Planning",
                "declined":          "Rejected",
            }.get(raw_status, raw_status.title())
        _input_state = rd.get("input_state") or {}
        result.append({
            "id": r.id,
            "quote_number": r.quote_number or None,
            # v1.47 — a REPAIRS costing has no body, so it reads as "REPAIRS"
            # rather than an em-dash. A Calculator-2 repair tick on a real body
            # keeps that body's name, exactly as before.
            "trailer":  (r.trailer_type.name if r.trailer_type
                         else ("REPAIRS" if bool(getattr(r, "is_repair", False)) else "—")),
            # RT3 — the body's family {id, name, colour, ink, sort_order}; None without a body
            "trailer_family": body_family.body_family(r.trailer_type) if r.trailer_type else None,
            "body_length": _dim_m(_len),
            "body_width":  _dim_m(_wid),
            "body_height": _dim_m(_hgt),
            "customer": r.customer.name if r.customer else "—",
            "contact_name": getattr(r, "contact_name", None),   # attention-of snapshot (0035)
            "end_user_company": getattr(r, "end_user_company", None),   # end-user snapshot (0040)
            # `user` is the CREATOR and keeps meaning exactly that — the board's
            # delete-your-own-draft gate compares it with the session username.
            "user":     r.user.username if r.user else "—",
            "created_by_user_id": r.user_id,
            # v1.52 capture-for-user — who the costing is FOR (the Rep column and
            # "My costings"): the captured-for rep, else the creator.
            "sales_rep":          attribution.rep_username(r),
            "sales_rep_user_id":  attribution.rep_user_id(r),
            "captured_for":       attribution.is_captured_for_someone_else(r),
            "created_at": r.created_at.strftime("%Y-%m-%d %H:%M") if r.created_at else "—",
            "grand_total": grand_total if full_access else None,   # net of discount (headline)
            "gross_total":     float(rd.get("selling_price") or rd.get("grand_total") or 0) if full_access else None,
            "discount_amount": (float(r.discount_amount) if getattr(r, "discount_amount", None) is not None
                                else (float(rd["discount_amount"]) if rd.get("discount_amount") is not None else 0)) if full_access else None,
            "discount_kind":   r.discount_kind if getattr(r, "discount_kind", None) is not None else rd.get("discount_kind"),
            # RT10 — the stored version, its REV (= version − 1: the first save is REV 0) and the chain: the live
            # revisions of this quote number, the latest one (highest version; tie → newer, then higher id), is_latest.
            **{k: chains[r.id][k] for k in ("version", "rev", "revision_count", "latest_version", "latest_rev",
                                            "latest_id", "is_latest")},
            "approved":   bool(r.approved_at),
            "approved_at": r.approved_at.strftime("%Y-%m-%d %H:%M") if r.approved_at else None,
            "approver":   r.approver.username if getattr(r, "approver", None) else None,
            "status":     raw_status,
            "mes_status": mes_status,
            "decline_reason": getattr(r, "decline_reason", None),
            "is_repair":  bool(getattr(r, "is_repair", False)),
            # v1.49 — soft-delete state. Present on every row so the client can
            # style a restored/deleted row without a second round trip.
            "deleted_at": r.deleted_at.strftime("%Y-%m-%d %H:%M") if getattr(r, "deleted_at", None) else None,
            "deleted_by": getattr(r, "deleted_by", None),
            # v1.48 — does this costing have an ICB-letterhead repair quotation?
            # NOT the same question as is_repair: Calculator 2's repair tick sets
            # that flag on a costing that still has a body, and the document
            # would be a page of blanks. The React detail page offers its
            # download button on this, so it matches the endpoint exactly.
            "has_repair_quote": has_repair_quote_document(r),
            # v1.50 — the R-series document number, so the board and the detail
            # page can SHOW the number the quotation prints (it was issued at
            # save since v1.47 but displayed nowhere — Lezette, 22 Aug). None on
            # body costings and on pre-R-series repairs.
            "repair_document_number": (rd.get("repair_document_number")
                                       or _input_state.get("repair_document_number")),
            # v1.51 — the mode this quote was last downloaded in, so the board's
            # own download chooser opens on the document that was sent.
            "repair_quote_print_mode": quote_document.stored_print_mode(rd),
            # v1.47 — the repair surface's own fields. These live on the costing's
            # result_json / input_state snapshot, NOT in repair_phases_json, which
            # is owned by /schedule-repair and holds the phase-entry LIST.
            # repair_scope is the name the React side already reads (the
            # RepairPhasePanel Scope block, CostingDetail's repair block).
            "repair_type":  rd.get("repair_type")  or _input_state.get("repair_type"),
            "repair_scope": rd.get("repair_scope") or _input_state.get("repair_scope"),
            "pre_job_sent_at":      r.pre_job_sent_at.strftime("%Y-%m-%d %H:%M") if getattr(r, "pre_job_sent_at", None) else None,
            "pre_job_confirmed_at": r.pre_job_confirmed_at.strftime("%Y-%m-%d %H:%M") if getattr(r, "pre_job_confirmed_at", None) else None,
            "job_number_assigned":  getattr(r, "job_number_assigned", None),
            "repair_phases":        json.loads(r.repair_phases_json) if getattr(r, "repair_phases_json", None) else None,
            # Work Order v4 — sign-off + planning ack fields (attestation text excluded to keep list payload lean).
            "pre_job_signoff_sales_at":      r.pre_job_signoff_sales_at.strftime("%Y-%m-%d %H:%M") if getattr(r, "pre_job_signoff_sales_at", None) else None,
            "pre_job_signoff_sales_by":      getattr(r, "pre_job_signoff_sales_by", None),
            "pre_job_signoff_production_at": r.pre_job_signoff_production_at.strftime("%Y-%m-%d %H:%M") if getattr(r, "pre_job_signoff_production_at", None) else None,
            "pre_job_signoff_production_by": getattr(r, "pre_job_signoff_production_by", None),
            "planning_acknowledged_at":      r.planning_acknowledged_at.strftime("%Y-%m-%d %H:%M") if getattr(r, "planning_acknowledged_at", None) else None,
            "planning_acknowledged_by":      getattr(r, "planning_acknowledged_by", None),
            # Work Order v4.2 — chassis ETA capture fields.
            "chassis_eta":                   r.chassis_eta.strftime("%Y-%m-%d") if getattr(r, "chassis_eta", None) else None,
            "chassis_eta_captured_at":       r.chassis_eta_captured_at.strftime("%Y-%m-%d %H:%M") if getattr(r, "chassis_eta_captured_at", None) else None,
            "chassis_eta_captured_by":       getattr(r, "chassis_eta_captured_by", None),
            "chassis_data":                  json.loads(r.chassis_data_json) if getattr(r, "chassis_data_json", None) else None,
            "chassis_received_at":           r.chassis_received_at.strftime("%Y-%m-%d") if getattr(r, "chassis_received_at", None) else None,
            "chassis_received_by":           getattr(r, "chassis_received_by", None),
        })
    return result


@router.post("/api/calculations/{record_id}/accept")
@router.post("/api/calculations/{record_id}/approve")  # legacy alias
async def api_mark_calculation_accepted(record_id: int, request: Request, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    rec = db.query(CalculationRecord).filter_by(id=record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Calculation not found")
    if rec.approved_at:
        return {
            "ok": True, "already_decided": True, "status": "accepted",
            "approved_at": rec.approved_at.strftime("%Y-%m-%d %H:%M"),
            "approver": rec.approver.username if rec.approver else (user.username if rec.approved_by_user_id == user.id else None),
        }
    # RT6 (RT6_RULING_1 Q3) — a costing that breaches its family's CURRENT insulation rule is not accepted: Accept
    # is the path to the floor. The saved costing is never altered; the user re-opens it, Removes, saves, accepts.
    rule_guard.refuse_saved(db, rec, "accepted")
    rec.approved_at = datetime.now(timezone.utc)
    rec.approved_by_user_id = user.id
    rec.status = "accepted"
    rec.decline_reason = None
    db.commit()
    db.refresh(rec)
    return {
        "ok": True, "already_decided": False, "status": "accepted",
        "approved_at": rec.approved_at.strftime("%Y-%m-%d %H:%M"),
        "approver": user.username,
    }


# ─── Capture for user (v1.52) ─────────────────────────────────────────────────
#
# The calculator's "Capture for" dropdown saves through /api/approve (above); these
# three routes are the rest of the feature: the dropdown's user list, and the costing
# detail page's attribution line + re-assign control. The rule itself lives in
# services/costing_attribution — nothing here decides who may credit whom.

def _costing_status(rec) -> str:
    return rec.status or ("accepted" if rec.approved_at else "pending")


def _attribution_payload(db: Session, rec, caller) -> dict:
    status = _costing_status(rec)
    return {
        "calculation_id": rec.id,
        "status": status,
        "creator": {"id": rec.user_id,
                    "username": rec.user.username if rec.user else None},
        "sales_rep": {"id": attribution.rep_user_id(rec),
                      "username": attribution.rep_username(rec, None)},
        "captured_for": attribution.is_captured_for_someone_else(rec),
        # Display only, like every other can_* on these payloads: the POST below
        # re-applies each condition and is the authority.
        "can_reassign": (user_can(caller, attribution.CAPTURE_PERMISSION, db)
                         and status == "pending"
                         and not getattr(rec, "deleted_at", None)),
        "journal": attribution.rep_journal(db, rec.id),
    }


@router.get("/api/capture-for/users")
async def api_capture_for_users(request: Request, db: Session = Depends(get_db)):
    """Every user the "Capture for" dropdown offers (Manage Users order)."""
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    if not user_can(user, attribution.CAPTURE_PERMISSION, db):
        raise HTTPException(status_code=403,
                            detail=f"Permission denied: {attribution.CAPTURE_PERMISSION}")
    return attribution.capture_for_candidates(db)


@router.get("/api/calculations/{record_id}/sales-rep")
async def api_get_costing_attribution(record_id: int, request: Request,
                                      db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    rec = db.query(CalculationRecord).filter_by(id=record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Calculation not found")
    return _attribution_payload(db, rec, user)


@router.post("/api/calculations/{record_id}/sales-rep")
async def api_reassign_costing(record_id: int, request: Request,
                               db: Session = Depends(get_db)):
    """Change who a PENDING costing was captured for. Body: {"sales_rep_user_id": id|null}.

    Frozen once the costing is decided (accepted, declined or further on), with the rest
    of the quote — the same line the edit path draws. The creator is never touched.
    """
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    # The route IS the admin control, so it is gated outright — even a request that
    # would change nothing is refused to a caller without the key.
    if not user_can(user, attribution.CAPTURE_PERMISSION, db):
        raise HTTPException(status_code=403,
                            detail=f"Permission denied: {attribution.CAPTURE_PERMISSION}")
    body = await request.json()
    if not isinstance(body, dict) or "sales_rep_user_id" not in body:
        raise HTTPException(status_code=422, detail="sales_rep_user_id is required.")
    # Row-locked so two admins re-assigning the same costing journal in order, each
    # "from" being the other's "to".
    rec = (db.query(CalculationRecord).filter_by(id=record_id)
             .with_for_update().first())
    if not rec:
        raise HTTPException(status_code=404, detail="Calculation not found")
    if getattr(rec, "deleted_at", None):
        raise HTTPException(
            status_code=409,
            detail="This costing has been deleted. Restore it before changing who it "
                   "was captured for.")
    status = _costing_status(rec)
    if status != "pending":
        raise HTTPException(
            status_code=409,
            detail=(f"This costing is {status}, so who it was captured for is frozen "
                    "with the rest of the quote. Only a pending costing can be "
                    "re-assigned."))
    change = attribution.plan_rep_change(
        db, user, body.get("sales_rep_user_id"), creator_id=rec.user_id,
        current_stored=rec.sales_rep_user_id, is_new=False)
    if change.changed:
        rec.sales_rep_user_id = change.stored
        attribution.record_rep_change(db, rec, change, user)
        db.commit()
        db.refresh(rec)
        logging.getLogger(__name__).info(
            "COSTING RE-ASSIGNED id=%s quote=%s from=%s to=%s by=%s", rec.id,
            rec.quote_number, getattr(change.from_user, "username", None),
            getattr(change.to_user, "username", None), user.username)
    else:
        db.rollback()   # release the row lock
    return {"changed": change.changed, **_attribution_payload(db, rec, user)}


@router.post("/api/calculations/{record_id}/decline")
async def api_mark_calculation_declined(record_id: int, request: Request, db: Session = Depends(get_db)):
    user = get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    rec = db.query(CalculationRecord).filter_by(id=record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Calculation not found")
    body = await request.json()
    reason = (body.get("reason") or "").strip()
    if not reason:
        raise HTTPException(status_code=400, detail="A decline reason is required")
    rec.approved_at         = datetime.now(timezone.utc)
    rec.approved_by_user_id = user.id
    rec.status              = "declined"
    rec.decline_reason      = reason
    db.commit()
    db.refresh(rec)
    return {
        "ok": True, "already_decided": False, "status": "declined",
        "decline_reason": reason,
        "approved_at": rec.approved_at.strftime("%Y-%m-%d %H:%M"),
        "approver": user.username,
    }


def costing_delete_blockers(db: Session, record_id: int) -> list[str]:
    """Why this costing may not be deleted — empty list means it is safe to go.

    v1.49. Michael's rule: a repair that has NOT been scheduled can be deleted; one
    that HAS been scheduled cannot, and is rejected from the Planning board instead.

    EXACTLY three things in either schema reference a costing (verified against
    information_schema, not inferred from the models — the two that matter are
    cross-schema and declared in MIGRATIONS, so a grep of database.py finds
    neither):

        icb_costings.validated_references.calculation_id   ON DELETE CASCADE
        icb_mes.prejob_cards.calculation_id                ON DELETE RESTRICT
        icb_mes.production_jobs.calculation_record_id      NO FOREIGN KEY AT ALL

    Those last two are what "scheduled" means in practice, and they are also why
    the delete is SOFT. Had it stayed a hard delete they would have failed in
    opposite directions: the Pre-Job Card raises a ForeignKeyViolation (a 500 with
    a Postgres message), while the production job raises nothing at all — the FK
    migration 0003 describes is absent from the live database, so the row would
    simply be left pointing at a costing that no longer exists.

    Checked here even though the delete is now soft, because "scheduled" is a
    product rule, not a database accident: a job on the floor must not be able to
    lose the quote it came from, however gently.
    """
    blockers: list[str] = []
    card = db.execute(sqltext(
        "SELECT id FROM icb_mes.prejob_cards WHERE calculation_id = :i LIMIT 1"
    ), {"i": record_id}).first()
    if card:
        blockers.append(f"it has Pre-Job Card #{card[0]}")
    # v1.49 — a REJECTED job no longer counts as scheduled. Rejecting from the
    # Planning board is the sanctioned way out of a scheduled repair, and it would
    # be a dead end if the costing stayed undeletable afterwards.
    job = db.execute(sqltext(
        "SELECT id, job_number FROM icb_mes.production_jobs "
        "WHERE calculation_record_id = :i AND coalesce(status, '') <> 'rejected' LIMIT 1"
    ), {"i": record_id}).first()
    if job:
        blockers.append(f"it is scheduled as production job {job[1] or f'#{job[0]}'}")
    return blockers


def _own_draft_delete_refusal(user, rec) -> str | None:
    """Why a NON-ADMIN key-holder may not delete this costing — None means go.

    v1.50. Michael ratified widening the soft delete to Internal Sales under three
    conditions, ALL of which must hold: the requester created it, it is still a
    pending draft, and nothing downstream has moved on it. This states them.

    Deliberately NOT called for admins: admin's reach is unchanged by this WO, and
    folding it in here would have quietly narrowed it to admin's own drafts.

    The lifecycle test is `status == "pending"` — the one status that means nobody
    has acted. Testing NOT-accepted instead would have let a DECLINED costing
    through, and a decline is a record of a customer's answer, not a draft. The
    pre_job_* stamps are checked as well as the status even though the status
    moves with them, because they are the fields that actually record the send and
    the confirmation, and a costing carrying either is by definition not untouched
    — a status that failed to advance must not become a way in. Scheduled work is
    NOT tested here: costing_delete_blockers already refuses it for everyone, with
    a better sentence, and duplicating the rule would let the two drift apart.

    Every branch returns a sentence written for the person who right-clicked; the
    UI shows `detail` verbatim.
    """
    if getattr(rec, "user_id", None) != getattr(user, "id", None):
        owner = rec.user.username if getattr(rec, "user", None) else "someone else"
        return (f"This costing was created by {owner}. You can only delete costings "
                "you created yourself — ask an administrator to remove it.")
    status = (getattr(rec, "status", None) or "").strip().lower()
    if status != "pending":
        label = {"accepted": "has been accepted",
                 "declined": "has been declined",
                 "pre_job_sent": "has had its pre-job card sent",
                 "pre_job_confirmed": "has a confirmed pre-job card",
                 "planning": "is on the Planning board"}.get(status, f"is {status}")
        return (f"This costing {label}, so it is no longer a draft. Only a pending "
                "costing can be deleted — ask an administrator to remove it.")
    if getattr(rec, "pre_job_sent_at", None) or getattr(rec, "pre_job_confirmed_at", None):
        return ("This costing has already gone to production as a pre-job card. "
                "Ask an administrator to remove it.")
    return None


@router.delete("/api/calculations/{record_id}")
async def api_delete_calculation(record_id: int, request: Request, db: Session = Depends(get_db)):
    """SOFT-delete a costing. Admin, or Internal Sales on its OWN pending draft.

    Ratified by Michael, 18 Aug 2026: a deleted costing "only disappears from the
    costing board. It will only show if the user selects a 'Deleted' pill". So the
    row stays and every reference to it keeps resolving — this stamps deleted_at.

    Through v1.48 this route was a bare `db.delete(rec)`. That was unsafe in two
    different directions at once (see costing_delete_blockers), and it is why the
    soft delete is the right shape rather than merely the gentler one.

    v1.50 (Michael, 20 Aug) widens the gate from admin-only to admin OR the
    `costings.delete_own_draft` key (seeded {admin, full}), TIGHTLY: holding the
    key is permission to delete YOUR OWN UNTOUCHED draft, not permission to
    delete. `_own_draft_delete_refusal` states the extra conditions and is applied
    only to non-admins, so admin's unrestricted behaviour is unchanged — it still
    passes on someone else's costing and on an accepted one, exactly as before.

    require_admin itself is untouched, and RESTORE stays on it: undelete is a
    correction, not a sales action.

    The route and the method are unchanged, so the legacy dashboard's existing
    right-click keeps working against it.
    """
    from ..deps import require_user, user_can
    user = require_user(request, db)
    is_admin = getattr(user, "role", None) == "admin"
    if not is_admin and not user_can(user, "costings.delete_own_draft", db):
        raise HTTPException(status_code=403, detail="Admin access required")
    rec = db.query(CalculationRecord).filter_by(id=record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Calculation not found")
    if getattr(rec, "deleted_at", None):
        # Idempotent: a double right-click, or two admins on the same row, must
        # not read as a failure.
        return {"ok": True, "already_deleted": True,
                "deleted": rec.quote_number or f"#{rec.id}"}

    if not is_admin:
        refusal = _own_draft_delete_refusal(user, rec)
        if refusal:
            raise HTTPException(status_code=403, detail=refusal)

    blockers = costing_delete_blockers(db, record_id)
    if blockers:
        # 409, and `detail` is a sentence written for the person who right-clicked
        # — the UI shows it verbatim.
        raise HTTPException(
            status_code=409,
            detail=("This costing cannot be deleted because "
                    + " and ".join(blockers)
                    + ". Reject it from the Planning board instead."))

    rec.deleted_at = datetime.now(timezone.utc)
    rec.deleted_by = getattr(user, "username", None)
    db.commit()
    logging.getLogger(__name__).warning(
        "COSTING SOFT-DELETED id=%s quote=%s repair=%s by=%s",
        record_id, rec.quote_number, bool(getattr(rec, "is_repair", False)),
        rec.deleted_by)
    return {"ok": True, "deleted": rec.quote_number or f"#{rec.id}"}


@router.post("/api/calculations/{record_id}/restore")
async def api_restore_calculation(record_id: int, request: Request, db: Session = Depends(get_db)):
    """Put a soft-deleted costing back on the board. Admin only.

    The whole point of a soft delete is that it is reversible; without this the
    "Deleted" pill would be a graveyard with no way out, and the only recovery
    would be a DBA. `status` was never overwritten, so the costing returns to the
    exact lifecycle state it was in.
    """
    from ..deps import require_admin
    user = require_admin(request, db)
    rec = db.query(CalculationRecord).filter_by(id=record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Calculation not found")
    if not getattr(rec, "deleted_at", None):
        return {"ok": True, "already_live": True}
    rec.deleted_at = None
    rec.deleted_by = None
    db.commit()
    logging.getLogger(__name__).warning(
        "COSTING RESTORED id=%s quote=%s by=%s",
        record_id, rec.quote_number, getattr(user, "username", "?"))
    return {"ok": True, "restored": rec.quote_number or f"#{rec.id}"}


@router.get("/api/calculations/{record_id}")
@integration_readable   # RT4 — the mark the app-wide sign-in gate honours (the inline resolver below stays)
async def api_get_calculation(record_id: int, request: Request, db: Session = Depends(get_db)):
    # v1.43 (ADR 0038): allowlisted for ERP token reads (Pack §4 — full costing detail).
    # The bearer branch must run BEFORE get_current_user, whose chokepoint guard
    # 403s any bearer request that reaches it. Session behaviour is unchanged.
    user = integration_identity_if_bearer(request) or get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401)
    rec = db.query(CalculationRecord).filter_by(id=record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Calculation not found")
    try:
        dims = json.loads(rec.dimensions_json) if rec.dimensions_json else {}
    except Exception:
        dims = {}
    try:
        result_data = json.loads(rec.result_json) if rec.result_json else {}
    except Exception:
        result_data = {}
    input_state = result_data.get("input_state") or {}
    status = rec.status or ("accepted" if rec.approved_at else "pending")
    bom_rows = (db.query(BillOfMaterial)
                .filter_by(trailer_type_id=rec.trailer_type_id, is_body_option=True)
                .options(*_bom_load_options())
                .all())
    body_options_display = _derive_body_options_display(
        bom_rows, input_state, result_data.get("body_variables"))
    _frozen_ok, _frozen_why = frozen_quote.capability(rec, result_data)
    _chain = revisions.chain_info(db, [rec])[rec.id]
    return {
        "id": rec.id,
        "trailer_type_id": rec.trailer_type_id,
        "customer_id":     rec.customer_id,
        # v1.52 capture-for-user. sales_rep_user_id is the RESOLVED rep (captured-for,
        # else the creator) — what the calculator's "Capture for" dropdown re-selects
        # on edit, so an admin who only fixes a price never silently re-assigns.
        "created_by_user_id":  rec.user_id,
        "created_by_username": rec.user.username if rec.user else None,
        "sales_rep_user_id":   attribution.rep_user_id(rec),
        "sales_rep_username":  attribution.rep_username(rec, None),
        "captured_for":        attribution.is_captured_for_someone_else(rec),
        # Contact snapshot (migration 0035) — contact_id drives edit-mode re-selection;
        # the snapshot fields are the historical display values.
        "contact_id":        rec.contact_id,
        "contact_name":      rec.contact_name,
        "contact_email":     rec.contact_email,
        "contact_telephone": rec.contact_telephone,
        "contact_role":      rec.contact_role,
        # End-user snapshot (migration 0040) — end_user_id drives edit/duplicate
        # re-selection; the snapshot fields are the historical display values.
        "end_user_id":                 rec.end_user_id,
        "end_user_company":            rec.end_user_company,
        "end_user_contact_name":       rec.end_user_contact_name,
        "end_user_contact_email":      rec.end_user_contact_email,
        "end_user_contact_telephone":  rec.end_user_contact_telephone,
        "end_user_contact_role":       rec.end_user_contact_role,
        "dimensions":      dims,
        "profit_margin":   float(result_data.get("profit_margin")
                                 or input_state.get("profit_margin") or 0),
        # ── Edit-mode fields (used by /calculator?edit=) ──────────────────────
        "status":        status,
        # RT10 — the same chain fields as the list (one helper), and the Revisions list for the costing view
        **{k: _chain[k] for k in ("version", "rev", "revision_count", "latest_version", "latest_rev", "latest_id",
                                  "is_latest")},
        # the REV a Save as Rev. of this quote will get (max over the chain, deleted rows included, + 1) — what the
        # edit-save modal offers; the save itself decides it again under the row lock
        "next_rev":      revisions.rev_number(_chain["max_version"] + 1),
        "revisions":     revisions.revisions_of(db, rec),
        "quote_number":  rec.quote_number,
        "is_repair":     bool(getattr(rec, "is_repair", False)),
        # v1.47 — repair surface + free-hand line re-hydration for /calculator?edit=.
        # A trailer-less repair reopens straight into the repair surface.
        "repair_mode":     rec.trailer_type_id is None and bool(getattr(rec, "is_repair", False)),
        "repair_type":     result_data.get("repair_type")  or input_state.get("repair_type"),
        "repair_scope":    result_data.get("repair_scope") or input_state.get("repair_scope"),
        "repair_lines":    input_state.get("repair_lines") or [],
        "repair_vehicle":  input_state.get("repair_vehicle"),
        "free_hand_lines": input_state.get("free_hand_lines") or [],
        # The quotation document's header fields (D8). Returned so reopening a
        # repair restores what was typed — without these the surface rebuilds
        # with the lines intact but the vehicle registration, delivery address
        # and contact silently blank, which is worse than refusing to open it.
        "vehicle_registration": input_state.get("vehicle_registration"),
        # v1.51 — the caption above that value, and the print mode this quote
        # was last downloaded in. Both restore the surface to the state the
        # document was produced from; without them an edit silently resets the
        # caption to the default and the chooser opens on the wrong option.
        "vehicle_reference_label": input_state.get("vehicle_reference_label"),
        "repair_quote_print_mode": quote_document.stored_print_mode(result_data),
        "delivery_address":     input_state.get("delivery_address"),
        "icb_contact_name":     input_state.get("icb_contact_name"),
        "icb_contact_phone":    input_state.get("icb_contact_phone"),
        "payment_terms":        input_state.get("payment_terms"),
        # Immutable once issued (D6) — carried so an edit-save copies it forward
        # rather than burning a second number off the R-series.
        "repair_document_number": (result_data.get("repair_document_number")
                                   or input_state.get("repair_document_number")),
        # Price overrides survive on every record (overrides_by_bom); option
        # toggles only on records saved with the input_state snapshot.
        "overrides":               result_data.get("overrides_by_bom")
                                   or input_state.get("overrides") or {},
        "override_reasons":        result_data.get("override_reasons_by_bom")
                                   or input_state.get("override_reasons") or {},
        # RT13 — quantities set for this quote, {bom_id: number} + {bom_id: reason} ({} on every older record)
        "qty_overrides":           qty_override.saved(result_data)[0],
        "qty_override_reasons":    qty_override.saved(result_data)[1],
        "body_option_selections":    input_state.get("body_option_selections") or {},
        # v1.51 — restores the saved PU foam grade on edit-load; a record with no
        # key reads as 32D.
        "insulation_foam":           pu_foam.normalise(input_state.get("insulation_foam")),
        "excluded_categories":       input_state.get("excluded_categories") or [],
        "flag_overrides":            input_state.get("flag_overrides") or {},
        "user_excluded_bom_ids":     input_state.get("user_excluded_bom_ids") or [],
        "optional_sections_enabled": input_state.get("optional_sections_enabled") or [],
        # Profit ratio lives at the top level of result_json on every record that
        # used one (set by _apply_chassis_and_margin) — read it there first so the
        # calculator restores the selling-price ratio on edit and the total doesn't
        # jump. input_state is only the fallback for the (redundant) newer copy.
        "ratio_value":               result_data.get("ratio_value")
                                     if result_data.get("ratio_value") is not None
                                     else input_state.get("ratio_value"),
        "ratio_label":               result_data.get("ratio_label")
                                     or input_state.get("ratio_label"),
        # Full UI snapshot + chassis for faithful re-hydration on edit.
        "ui_snapshot":   input_state.get("ui_snapshot") or {},
        "chassis":       input_state.get("chassis") or result_data.get("chassis"),
        # Discount (prefer the dedicated columns; fall back to result_json).
        "discount_kind":   rec.discount_kind   if rec.discount_kind   is not None else result_data.get("discount_kind"),
        "discount_input":  rec.discount_input  if rec.discount_input  is not None else result_data.get("discount_input"),
        "discount_amount": rec.discount_amount if rec.discount_amount is not None else result_data.get("discount_amount"),
        "net_total":       rec.net_total       if rec.net_total       is not None else result_data.get("net_total"),
        # The saved result itself (sans the bulky input_state echo) so the editor
        # can display the original figures and run a balance check against them.
        # v1.54 — its items in the calculator's line order: this is what the costing
        # page's bill of materials renders. The editor's consumers (edit replay,
        # optional-section restore, balance check) key on bom_id and totals, never on
        # position, so the order is free to follow the calculator.
        "saved_result":  {k: v for k, v in order_result_items(
                              db, result_data, rec.trailer_type_id).items()
                          if k != "input_state"},
        # RT8 — frozen editing: can this record be edited at its saved prices (else it opens read-only, with
        # re-pricing as the way to edit it); when it was last saved (every save from v1.62.0 stamps it; an older
        # record has none, and created_at would mislead for an overwritten quote); how its formula library is held;
        # and, on a re-priced revision, where it came from and what changed.
        "frozen_capable":  _frozen_ok,
        "frozen_reason":   _frozen_why,
        # RT6 under RT8 — the saved quote's breaches of its family's CURRENT rule, shown on the frozen screen on
        # open (no calculation runs there); the save refuses them and points to re-pricing
        "rule_breaches":   rule_guard.saved_breaches(db, rec),
        "saved_at":        result_data.get("saved_at"),
        "frozen_library":  ("stored" if isinstance(result_data.get("formula_library"), dict)
                            else "values" if result_data.get("formula_library_resolved") else "none"),
        "repriced":        result_data.get("repriced"),
        # Derived door/insulation/floor-type summary for the costing detail page
        # (v1.42 body options panel). None when nothing is derivable.
        "body_options_display": body_options_display,
    }
