"""RT13 (Phase 1) — "Edit quantity for this quote".

A sales user sets a BOM line's quantity for ONE quote, as "Edit price for this quote" sets its price. The body template
is never written. The typed number IS the quantity costed: no section multiplier and no waste are added to it
(RT13_RULING_1B, default 2 — its own map, not ``formula_overrides``).

The wire shape, on /api/calculate, the frozen replay, the re-price preview and /api/approve::

    qty_overrides        {bom_id: number}     a number of 0 or more
    qty_override_reasons {bom_id: text}       5 characters or more, required for every quantity (the audit trail)

``from_body`` is the ONE validator every route calls (HTTP 400, plain words). ``apply`` marks the matching lines before
``calculate_bom``, which costs the marked quantity. A payload without the key leaves every line byte-identical to
before RT13: ``apply`` adds nothing and ``calculate_bom`` adds the three line keys only to a marked line.

Saved with the costing: ``result_json.qty_overrides`` / ``qty_override_reasons_by_bom`` / ``_by_name`` and
``input_state.qty_overrides`` / ``qty_override_reasons`` — only when the quote has one, so a quote without any is stored
exactly as before.
"""
from __future__ import annotations

import math

from fastapi import HTTPException

#: The shortest reason accepted (the price override's rule, the same number on the page).
MIN_REASON = 5
#: A typed quantity is kept to the 4 decimals the line shows, so line cost = shown quantity x unit price.
DP = 4

NOT_A_MAP = "Quantities set for this quote could not be read. Reload the page and try again."
NOT_A_LINE = "A quantity was set on a line this body does not have. Reload the page and try again."
NOT_A_NUMBER = "A quantity set for this quote must be a number of 0 or more."
NO_REASON = f"A quantity set for this quote needs a reason of at least {MIN_REASON} characters."


def _bad(message: str) -> HTTPException:
    return HTTPException(status_code=400, detail=message)


def from_body(body: dict) -> tuple[dict[str, float], dict[str, str]]:
    """({bom_id: quantity}, {bom_id: reason}) from a request body, or HTTP 400 in plain words. No key, None or {} → none."""
    raw = body.get("qty_overrides")
    if raw is None or raw == {}:
        return {}, {}
    reasons = body.get("qty_override_reasons")
    if reasons is None:
        reasons = {}
    if not isinstance(raw, dict) or not isinstance(reasons, dict):
        raise _bad(NOT_A_MAP)
    reasons = {str(k).strip(): v for k, v in reasons.items()}
    qty: dict[str, float] = {}
    why: dict[str, str] = {}
    for k, v in raw.items():
        key = str(k).strip()
        if not key.isdigit():
            raise _bad(NOT_A_LINE)
        if isinstance(v, bool) or v is None:
            raise _bad(NOT_A_NUMBER)
        try:
            q = float(v)
        except (TypeError, ValueError):
            raise _bad(NOT_A_NUMBER)
        if not math.isfinite(q) or q < 0:
            raise _bad(NOT_A_NUMBER)
        reason = str(reasons.get(key) or "").strip()
        if len(reason) < MIN_REASON:
            raise _bad(NO_REASON)
        qty[key] = round(q, DP)
        why[key] = reason
    return qty, why


def saved(data: dict) -> tuple[dict[str, float], dict[str, str]]:
    """The quantities a stored costing carries (result_json first, input_state as the fallback)."""
    st = data.get("input_state") if isinstance(data.get("input_state"), dict) else {}
    q = data.get("qty_overrides") or st.get("qty_overrides") or {}
    r = data.get("qty_override_reasons_by_bom") or st.get("qty_override_reasons") or {}
    if not isinstance(q, dict) or not isinstance(r, dict):
        return {}, {}
    return ({str(k): float(v) for k, v in q.items() if v is not None},
            {str(k): str(v) for k, v in r.items()})


def for_replay(body: dict, data: dict) -> tuple[dict[str, float], dict[str, str]]:
    """A frozen replay's quantities. The payload is the authority (the page always sends the key, {} included, so a
    quantity the user reverted goes back to the saved formula's); a payload WITHOUT the key comes from a page older than
    RT13, which cannot show or change them, so the quote keeps the ones it was saved with."""
    if "qty_overrides" in body:
        return from_body(body)
    return saved(data)


def apply(bom_items: list, qty: dict[str, float], reasons: dict[str, str]) -> None:
    """Mark the lines whose BOM row has a quantity for this quote. Free-hand lines carry their own typed quantity and
    are never marked."""
    if not qty:
        return
    for it in bom_items:
        if it.get("free_hand"):
            continue
        k = str(it.get("bom_id"))
        if k in qty:
            it["qty_override"] = qty[k]
            it["qty_override_reason"] = reasons.get(k, "")


def store(result: dict, input_state: dict, qty: dict[str, float], reasons: dict[str, str],
          names: dict[str, str]) -> None:
    """Write the quote's quantities onto a save, keyed by the BOM rows this body has (``names`` = {bom_id: material}).
    Nothing is written when there are none, and a carried-over input_state loses stale keys."""
    keep = {k: v for k, v in qty.items() if k in names}
    for key in ("qty_overrides", "qty_override_reasons_by_bom", "qty_override_reasons_by_name"):
        result.pop(key, None)
    for key in ("qty_overrides", "qty_override_reasons"):
        input_state.pop(key, None)
    if not keep:
        return
    why = {k: reasons.get(k, "") for k in keep}
    result["qty_overrides"] = dict(keep)
    result["qty_override_reasons_by_bom"] = dict(why)
    result["qty_override_reasons_by_name"] = {names[k]: r for k, r in why.items()}
    input_state["qty_overrides"] = dict(keep)
    input_state["qty_override_reasons"] = dict(why)
