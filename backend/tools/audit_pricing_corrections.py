r"""
tools/audit_pricing_corrections.py
──────────────────────────────────
v1.58 — the pricing corrections found by the September costing audit, applied
from ONE manifest (BA dispatch 2, default 3):

    docs/audit/pricing_corrections_2026-09/manifest.yaml

Each manifest entry names one bill_of_materials line by id AND by body /
section / material name, one field, the EXACT current value (the guard) and
the new value:

    - finding: F1
      body_id: 19
      body: FREEZER 2.3 METER
      section: SRD
      bom_id: 3576
      line: PU
      field: formula_expression
      current: 1.22*2.44*2
      new: (1.22*2.44*{SRD PU}/2.98)*(1.22*2.44)*2

Usage (from backend/, DATABASE_URL set):

    python tools/audit_pricing_corrections.py --target mirror                  dry-run
    python tools/audit_pricing_corrections.py --target mirror --apply          one transaction + journal
    python tools/audit_pricing_corrections.py --target mirror --revert J.json  byte-exact undo

Rules:
  * dry-run by default; --apply writes everything in ONE transaction;
  * every entry is either at its guard (-> changed) or already at its new value
    (-> skipped). Anything else is a guard mismatch and aborts the WHOLE apply
    before a single row is written — never assume the old value (the prod41
    lesson, 8 Sep);
  * idempotent: a second apply finds nothing to do;
  * journaled: the full before-row of every touched line and the id of every
    bom_override_history row written; --revert puts those rows back column for
    column and deletes the history rows (it refuses if a line moved since);
  * --target pins the database NAME (mirror = icb_prodmirror, prod =
    icb_platform, dev = icb, test = *_test): a DATABASE_URL pointing anywhere
    else is refused before anything is read.

A price (`unit_price_override`) change follows the September import: the line's
price_updated_at is stamped with the batch time and a bom_override_history row
is written for the admin trail. Formula and default changes touch nothing else.

v1.58.1 — `bom_conditions` (an item's inclusion rule, the column the Trailer
Designer's rule editor writes). The manifest gives the rule as a YAML list of
{option, equals, option_id}; the tool stores exactly the text the configurator
endpoint would (`json.dumps`, keys in the manifest's order). Guards and the
revert check compare it as CANONICAL JSON (sorted keys, no whitespace), so key
order or spacing never makes a false mismatch; --revert restores the stored text
from the journal's before-row. `body:` may list several names for one body_id
(dev and prod name some bodies differently); body_id stays exact.

Optional per-entry check — `equal_at: {length: 6.7}` evaluates the current and
the new formula through the MES formula engine at those dimensions (plus the
database's global variables and any `vars:` given) and refuses the manifest
unless they agree: the F3 substitutions must equal the literal 6.7 at 6.7 m.

v1.60.1 (RT4 Manifest S) — three more things a manifest can say:

  * `field: section` moves a line to another section. The value is the PAIR
    {id, name} — bom_section_id and the legacy bom_section string — guarded and
    written together, exactly as services.sections.move_rows_to_section writes
    them. The entry's `section:` names the line's current section string; the
    target section row must exist under that id and name.
  * a top-level `drafts:` list re-keys a body's Settings-page draft by the A2
    rule (services.sections.rewrite_draft_key): {finding, body_id, body,
    old_key, new_key, nodes}. Guard: exactly `nodes` category nodes keyed
    old_key and none keyed new_key (done: none old, `nodes` new). The journal
    keeps the whole before-payload; --revert restores it while the draft still
    holds the applied payload. Draft snapshots are never touched.
  * `expect_unused_after: [section ids]` — after the apply no line (by id or
    string) and no draft may name those sections. Before the apply, every line
    and draft naming them must be pending in this manifest; otherwise the run
    STOPs (RT4_RULING_1 Q3: "if any other body or draft still names one, STOP").

RT15 (the FINN plywood changeover) — five more things a manifest can say, in the same one transaction:

  * `field: material_id` re-points a line at another material. The value is the pair {id, name}; `id: null` means the
    record this manifest creates under that name. `line:` is always the line's material name BEFORE the manifest.
  * a top-level `materials:` list. Each entry is an `action`:
      create  {finding, action, new, used_by}              a new record (guard: no active record has that name);
      update  {finding, action, material_id, current, new, used_by}   name / unit / price of an existing record;
      retire  {finding, action, material_id, current}       is_active off (never deleted).
    `used_by` is the exact list of lines on the record once the manifest is applied: a line the manifest does not
    know about STOPs the run, so no other body is re-priced by a shared record. A price change writes a
    price_history row, as the materials screen does.
  * a top-level `remove:` list deletes template lines: {finding, body_id, body, section, bom_id, line, current}.
    `current` guards every column it names; a line anything else refers to is refused.
  * a top-level `draft_edits:` list edits a body's Settings-page draft: {finding, body_id, body, current_sha256,
    new_sha256, remove_nodes, remove_rules, flag_values}. Guard: the sha256 of the WHOLE stored payload, so a draft
    anyone saved since the manifest was made is refused; the edited payload must hash to new_sha256.
  * a top-level `unchanged:` list names what the new prices rest on but the manifest does not write: {bom_id, values}
    or {material_id, values}. Each value must be there before AND after (a line given its own price since the
    manifest was made would otherwise keep it, silently).

Before such a manifest commits, the run re-reads every row inside the transaction and rolls back unless all of it is
at its new value; a revert re-reads every row and rolls back unless all of it equals the journal's before-rows.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

BATCH_NOTE = "v1.58 costing-audit pricing corrections (Sept 2026 findings)"
DEFAULT_MANIFEST = (Path(__file__).resolve().parents[2]
                    / "docs" / "audit" / "pricing_corrections_2026-09" / "manifest.yaml")

TARGETS = {"mirror": "icb_prodmirror", "prod": "icb_platform", "dev": "icb", "test": None}
FIELDS = {"formula_expression": str, "unit_price_override": float, "body_option_default": bool,
          "bom_conditions": list, "section": dict, "material_id": dict}
PRICE_FIELD = "unit_price_override"
MATERIAL_FIELD = "material_id"
CONDITIONS_FIELD = "bom_conditions"
SECTION_FIELD = "section"
REVERT_COLUMNS = ("formula_expression", "unit_price_override", "body_option_default", "bom_conditions",
                  "price_updated_at", "bom_section_id", "bom_section", "material_id")
TOP_KEYS = {"note", "changes", "drafts", "expect_unused_after", "materials", "remove", "draft_edits", "unchanged"}
# what a `materials:` entry may name, and a `remove:` entry's `current` may guard
MATERIAL_VALUES = {"name": str, "unit_of_measure": str, "price_per_unit": float, "is_active": bool,
                   "category_id": int, "manufacture_sub_category": str}
REMOVE_VALUES = {"material_id": int, "formula_expression": str, "unit_price_override": float, "waste_percentage": float,
                 "bom_conditions": list, "sort_order": int, "is_body_option": bool}
# tables that refer to a line or a material and may keep doing so: the history of what it was
HISTORY_TABLES = {"price_history", "bom_override_history", "bom_snapshot_items"}
DRAFT_KEYS = {"finding", "body_id", "body", "old_key", "new_key", "nodes", "note"}
EQUAL_TOL = 1e-9
ENTRY_KEYS = {"finding", "body_id", "body", "section", "bom_id", "line", "field", "current", "new",
              "equal_at", "vars", "note"}


class ManifestError(SystemExit):
    pass


class GuardMismatch(RuntimeError):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


@dataclass(frozen=True)
class Change:
    finding: str
    body_id: int
    body: str
    section: str
    bom_id: int
    line: str
    field: str
    current: object
    new: object
    equal_at: dict | None = None
    vars: dict | None = None
    # every body name the identity guard accepts for body_id — a manifest may list the
    # dev AND prod names of one body (dev still says ICECREAM 4.9 UP where prod says
    # ICECREAM BODY LARGE); body_id itself stays exact
    bodies: tuple = ()

    @property
    def key(self) -> str:
        return f"{self.finding} bom={self.bom_id} {self.body} / {self.section} / {self.line} .{self.field}"


@dataclass(frozen=True)
class DraftChange:
    finding: str
    body_id: int
    body: str
    old_key: str
    new_key: str
    nodes: int

    @property
    def key(self) -> str:
        return f"{self.finding} draft of body {self.body_id} {self.body}: {self.old_key!r} -> {self.new_key!r}"


@dataclass(frozen=True)
class MaterialChange:
    finding: str
    action: str                    # create | update | retire
    material_id: int | None        # None: the record this manifest creates
    current: dict                  # what the record must hold today ({} for create)
    new: dict
    used_by: tuple = ()            # the lines on the record once applied (retire: none)

    @property
    def name(self) -> str:
        return self.new.get("name") or self.current["name"]

    @property
    def key(self) -> str:
        return f"{self.finding} material {self.material_id or 'new'} {self.name!r} ({self.action})"


@dataclass(frozen=True)
class Removal:
    finding: str
    body_id: int
    body: str
    section: str
    bom_id: int
    line: str
    current: dict

    @property
    def key(self) -> str:
        return f"{self.finding} bom={self.bom_id} {self.body} / {self.section} / {self.line} (remove)"


@dataclass(frozen=True)
class DraftEdit:
    finding: str
    body_id: int
    body: str
    current_sha256: str
    new_sha256: str
    remove_nodes: tuple = ()
    remove_rules: tuple = ()
    flag_values: tuple = ()        # (node id, current 0/1, new 0/1)

    @property
    def key(self) -> str:
        return f"{self.finding} draft of body {self.body_id} {self.body} (edit)"


@dataclass
class Extras:
    """The manifest's `materials:`, `remove:` and `draft_edits:` lists (RT15)."""
    materials: list[MaterialChange] = field(default_factory=list)
    removals: list[Removal] = field(default_factory=list)
    draft_edits: list[DraftEdit] = field(default_factory=list)
    unchanged: list[tuple[str, int, dict]] = field(default_factory=list)     # ("bom" | "material", id, values)

    def __bool__(self) -> bool:
        return bool(self.materials or self.removals or self.draft_edits or self.unchanged)


@dataclass
class Plan:
    todo: list[Change] = field(default_factory=list)
    done: list[Change] = field(default_factory=list)
    rows: dict[int, dict] = field(default_factory=dict)      # bom_id -> full current row
    draft_todo: list[DraftChange] = field(default_factory=list)
    draft_done: list[DraftChange] = field(default_factory=list)
    drafts: dict[int, str] = field(default_factory=dict)     # body_id -> current draft payload
    mat_todo: list[MaterialChange] = field(default_factory=list)
    mat_done: list[MaterialChange] = field(default_factory=list)
    mat_rows: dict[int, dict] = field(default_factory=dict)  # material_id -> full current row
    rem_todo: list[Removal] = field(default_factory=list)
    rem_done: list[Removal] = field(default_factory=list)
    edit_todo: list[DraftEdit] = field(default_factory=list)
    edit_done: list[DraftEdit] = field(default_factory=list)

    @property
    def n_todo(self) -> int:
        return len(self.todo) + len(self.draft_todo) + len(self.mat_todo) + len(self.rem_todo) + len(self.edit_todo)


# ── manifest ─────────────────────────────────────────────────────────────────

def _conditions_text(v):
    """A bom_conditions manifest value -> the exact text the configurator endpoint stores
    (trailers.py PATCH /items/{id}/conditions: `json.dumps(cleaned)`, default separators, keys
    in the order given — the manifest writes option, equals, option_id like the endpoint)."""
    if isinstance(v, str):
        try:
            v = json.loads(v)
        except ValueError:
            raise ManifestError(f"bom_conditions: not JSON: {v!r}")
    if isinstance(v, list):
        for c in v:
            if not (isinstance(c, dict) and isinstance(c.get("option"), str) and c.get("equals") in ("Y", "N")):
                raise ManifestError(f"bom_conditions: each condition needs option + equals Y/N, got {c!r}")
    elif not (isinstance(v, dict) and v.get("mode") in ("exclude", "always_exclude")):
        raise ManifestError(f"bom_conditions: expected a list of conditions or an exclude/always_exclude "
                            f"object, got {v!r}")
    return json.dumps(v)


def _canonical(field_name: str, v):
    """The value a guard compares. bom_conditions compares as canonical JSON (sorted keys, no
    whitespace), so key order or spacing in the stored text never causes a false mismatch. A section
    compares as the pair (id, name) — both columns, never one alone."""
    if field_name == SECTION_FIELD and isinstance(v, dict):
        return (v.get("id"), v.get("name"))
    if field_name != CONDITIONS_FIELD or v is None:
        return v
    try:
        return json.dumps(json.loads(v), sort_keys=True, separators=(",", ":"))
    except (ValueError, TypeError):
        return ("<unparseable>", v)          # never equal to a manifest value


def _same(field_name: str, a, b) -> bool:
    return _canonical(field_name, a) == _canonical(field_name, b)


def _coerce(field_name: str, v):
    if v is None:
        return None
    kind = FIELDS[field_name]
    if kind is dict:
        new_record = field_name == MATERIAL_FIELD and isinstance(v, dict) and v.get("id", 0) is None
        if not (isinstance(v, dict) and set(v) == {"id", "name"} and (new_record or isinstance(v["id"], int))
                and not isinstance(v["id"], bool) and isinstance(v["name"], str) and v["name"]):
            raise ManifestError(f"{field_name}: expected {{id: <int>, name: <text>}}, got {v!r}")
        return {"id": v["id"], "name": v["name"]}
    if kind is list:
        return _conditions_text(v)
    if kind is bool:
        if not isinstance(v, bool):
            raise ManifestError(f"{field_name}: expected true/false, got {v!r}")
        return v
    if kind is float:
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise ManifestError(f"{field_name}: expected a number or null, got {v!r}")
        return float(v)
    if not isinstance(v, str):
        raise ManifestError(f"{field_name}: expected a string, got {v!r}")
    return v


def load_manifest(path: Path) -> tuple[list[Change], str]:
    """(changes, sha256 of the manifest bytes). Refuses unknown keys/fields,
    duplicate (bom_id, field) pairs and no-op entries."""
    import yaml
    raw_bytes = Path(path).read_bytes()
    doc = yaml.safe_load(raw_bytes.decode("utf-8"))
    unknown = sorted(set(doc) - TOP_KEYS) if isinstance(doc, dict) else []
    if unknown:              # a list this tool does not read would otherwise be dropped without a word
        raise ManifestError(f"{path}: unknown top-level key(s) {unknown}")
    entries = doc.get("changes") if isinstance(doc, dict) else None
    if not isinstance(entries, list) or not entries:
        raise ManifestError(f"{path}: no `changes:` list")
    out: list[Change] = []
    seen: set[tuple[int, str]] = set()
    for i, e in enumerate(entries):
        where = f"{path.name} entry {i + 1}"
        if not isinstance(e, dict):
            raise ManifestError(f"{where}: not a mapping")
        extra = set(e) - ENTRY_KEYS
        missing = {"finding", "body_id", "body", "section", "bom_id", "line", "field", "current", "new"} - set(e)
        if extra or missing:
            raise ManifestError(f"{where}: unknown keys {sorted(extra)} / missing keys {sorted(missing)}")
        if e["field"] not in FIELDS:
            raise ManifestError(f"{where}: field {e['field']!r} is not one this tool writes {sorted(FIELDS)}")
        cur = _coerce(e["field"], e["current"])
        new = _coerce(e["field"], e["new"])
        names = e["body"] if isinstance(e["body"], list) else [e["body"]]
        if not names or not all(isinstance(n, str) and n for n in names):
            raise ManifestError(f"{where}: body must be a name or a list of names")
        if e["field"] == MATERIAL_FIELD and (cur is None or new is None or cur["id"] is None
                                             or cur["name"] != str(e["line"])):
            raise ManifestError(f"{where}: material_id needs current {{id, name}} (the name is `line:`) and new")
        if _same(e["field"], cur, new):
            raise ManifestError(f"{where}: current == new ({cur!r}) — a no-op entry is a manifest mistake")
        k = (int(e["bom_id"]), e["field"])
        if k in seen:
            raise ManifestError(f"{where}: bom {k[0]} field {k[1]} appears twice")
        seen.add(k)
        if e.get("equal_at") is not None and e["field"] != "formula_expression":
            raise ManifestError(f"{where}: equal_at only applies to formula_expression")
        if e["field"] == SECTION_FIELD and str(e["section"]) != cur["name"]:
            raise ManifestError(f"{where}: `section:` {e['section']!r} must be the line's current section "
                                f"string {cur['name']!r}")
        out.append(Change(finding=str(e["finding"]), body_id=int(e["body_id"]), body=" | ".join(names),
                          section=str(e["section"]), bom_id=int(e["bom_id"]), line=str(e["line"]),
                          field=e["field"], current=cur, new=new,
                          equal_at=e.get("equal_at"), vars=e.get("vars"), bodies=tuple(names)))
    return out, hashlib.sha256(raw_bytes).hexdigest()


def load_drafts(path: Path) -> list[DraftChange]:
    """The manifest's optional top-level `drafts:` list (v1.60.1)."""
    import yaml
    doc = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    entries = (doc.get("drafts") if isinstance(doc, dict) else None) or []
    if not isinstance(entries, list):
        raise ManifestError(f"{path}: `drafts:` must be a list")
    out, seen = [], set()
    need = {"finding", "body_id", "body", "old_key", "new_key", "nodes"}
    for i, e in enumerate(entries):
        where = f"{Path(path).name} drafts entry {i + 1}"
        if not isinstance(e, dict) or set(e) - DRAFT_KEYS or need - set(e):
            raise ManifestError(f"{where}: needs exactly finding, body_id, body, old_key, new_key, nodes (+ note)")
        if not (isinstance(e["nodes"], int) and not isinstance(e["nodes"], bool) and e["nodes"] > 0):
            raise ManifestError(f"{where}: nodes must be a positive integer")
        if str(e["old_key"]).strip().upper() == str(e["new_key"]).strip().upper():
            raise ManifestError(f"{where}: old_key == new_key — a no-op entry is a manifest mistake")
        k = (int(e["body_id"]), str(e["old_key"]).strip().upper())
        if k in seen:
            raise ManifestError(f"{where}: body {k[0]} key {k[1]!r} appears twice")
        seen.add(k)
        out.append(DraftChange(finding=str(e["finding"]), body_id=int(e["body_id"]), body=str(e["body"]),
                               old_key=str(e["old_key"]), new_key=str(e["new_key"]), nodes=int(e["nodes"])))
    return out


def load_expect_unused(path: Path) -> list[int]:
    """The manifest's optional `expect_unused_after:` section ids (v1.60.1)."""
    import yaml
    doc = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    ids = (doc.get("expect_unused_after") if isinstance(doc, dict) else None) or []
    if not (isinstance(ids, list) and all(isinstance(i, int) and not isinstance(i, bool) for i in ids)):
        raise ManifestError(f"{path}: `expect_unused_after:` must be a list of section ids")
    return ids


def _values(raw, allowed: dict, where: str) -> dict:
    """A guard / value mapping of one entry, every key known and typed."""
    if not isinstance(raw, dict) or not raw or set(raw) - set(allowed):
        raise ManifestError(f"{where}: needs a mapping of {sorted(allowed)}, got {raw!r}")
    out = {}
    for k, v in raw.items():
        kind = allowed[k]
        if v is None:
            out[k] = None
        elif kind is list:
            out[k] = _conditions_text(v)
        elif kind is float and isinstance(v, (int, float)) and not isinstance(v, bool):
            out[k] = float(v)
        elif (isinstance(v, kind) and not (kind is int and isinstance(v, bool))) and v != "":
            out[k] = v
        else:
            raise ManifestError(f"{where}: {k}: expected {kind.__name__}, got {v!r}")
    return out


def _entries(doc: dict, key: str, name: str, need: set, may: set = frozenset({"note"})) -> list[tuple[str, dict]]:
    raw = doc.get(key) or []
    if not isinstance(raw, list):
        raise ManifestError(f"{name}: `{key}:` must be a list")
    out = []
    for i, e in enumerate(raw):
        where = f"{name} {key} entry {i + 1}"
        if not isinstance(e, dict) or need - set(e) or set(e) - need - set(may):
            raise ManifestError(f"{where}: needs exactly {sorted(need)} (+ {sorted(may)})")
        out.append((where, e))
    return out


def _int_list(v, where: str) -> tuple:
    if not (isinstance(v, list) and all(isinstance(i, int) and not isinstance(i, bool) for i in v)
            and len(set(v)) == len(v)):
        raise ManifestError(f"{where}: expected a list of line ids, got {v!r}")
    return tuple(v)


def load_extras(path: Path) -> Extras:
    """The manifest's `materials:`, `remove:` and `draft_edits:` lists (RT15), checked as strictly as `changes:`."""
    import yaml
    doc, name = yaml.safe_load(Path(path).read_text(encoding="utf-8")), Path(path).name
    out = Extras()
    raw = doc.get("materials") or []
    actions = {"create": {"new", "used_by"}, "update": {"material_id", "current", "new", "used_by"},
               "retire": {"material_id", "current"}}
    for i, e in enumerate(raw if isinstance(raw, list) else [raw]):
        act = e.get("action") if isinstance(e, dict) else None
        if act not in actions:
            raise ManifestError(f"{name} materials entry {i + 1}: action must be one of {sorted(actions)}")
        (where, e), = _entries({"materials": [e]}, "materials", name, {"finding", "action"} | actions[act])
        where = f"{name} materials entry {i + 1}"
        cur = _values(e["current"], MATERIAL_VALUES, where) if act != "create" else {}
        new = _values(e["new"], MATERIAL_VALUES, where) if act != "retire" else {"is_active": False}
        if act == "create" and ("is_active" in new or any(
                new.get(k) is None for k in ("name", "unit_of_measure", "price_per_unit", "category_id"))):
            raise ManifestError(f"{where}: a new record needs name, unit_of_measure, price_per_unit and category_id")
        if act != "create" and (cur.get("is_active") is not True or not cur.get("name")):
            raise ManifestError(f"{where}: `current` must name the record and say is_active: true")
        if act == "update" and (set(new) - set(cur) or "is_active" in new
                                or any(new[k] == cur[k] for k in new) or not new):
            raise ManifestError(f"{where}: `new` may only hold values that differ from a guarded `current`")
        if act != "create" and (isinstance(e["material_id"], bool) or not isinstance(e["material_id"], int)):
            raise ManifestError(f"{where}: material_id must be a number")
        out.materials.append(MaterialChange(
            finding=str(e["finding"]), action=act, material_id=e.get("material_id"), current=cur, new=new,
            used_by=_int_list(e["used_by"], where) if act != "retire" else ()))
    ids = [m.material_id for m in out.materials if m.material_id is not None]
    created = [m.name for m in out.materials if m.action == "create"]
    if len(ids) != len(set(ids)) or len(created) != len(set(created)):
        raise ManifestError(f"{name}: a material appears twice")
    for where, e in _entries(doc, "remove", name, {"finding", "body_id", "body", "section", "bom_id", "line", "current"}):
        cur = _values(e["current"], REMOVE_VALUES, where)
        if not {"material_id", "formula_expression", "unit_price_override"} <= set(cur) or cur.get("is_body_option") is not False:
            raise ManifestError(f"{where}: `current` must guard material_id, formula_expression, unit_price_override "
                                "and say is_body_option: false (a master option row is never removed)")
        out.removals.append(Removal(finding=str(e["finding"]), body_id=int(e["body_id"]), body=str(e["body"]),
                                    section=str(e["section"]), bom_id=int(e["bom_id"]), line=str(e["line"]), current=cur))
    if len({r.bom_id for r in out.removals}) != len(out.removals):
        raise ManifestError(f"{name}: a line is removed twice")
    lists = {"remove_nodes", "remove_rules", "flag_values"}
    for where, e in _entries(doc, "draft_edits", name, {"finding", "body_id", "body", "current_sha256", "new_sha256"},
                             {"note"} | lists):
        flags = e.get("flag_values") or {}
        if not any(e.get(k) for k in lists) or not isinstance(flags, dict) \
                or any(not (isinstance(v, list) and sorted(v) == [0, 1]) for v in flags.values()):
            raise ManifestError(f"{where}: needs remove_nodes / remove_rules / flag_values {{node: [0, 1] or [1, 0]}}")
        if any(len(str(e[k])) != 64 for k in ("current_sha256", "new_sha256")) or e["current_sha256"] == e["new_sha256"]:
            raise ManifestError(f"{where}: current_sha256 and new_sha256 must be two different sha256 values")
        out.draft_edits.append(DraftEdit(
            finding=str(e["finding"]), body_id=int(e["body_id"]), body=str(e["body"]),
            current_sha256=e["current_sha256"], new_sha256=e["new_sha256"],
            remove_nodes=tuple(str(x) for x in e.get("remove_nodes") or []),
            remove_rules=tuple(str(x) for x in e.get("remove_rules") or []),
            flag_values=tuple((str(k), v[0], v[1]) for k, v in flags.items())))
    bodies = [d.body_id for d in out.draft_edits] + [d["body_id"] for d in (doc.get("drafts") or [])]
    if len({d.body_id for d in out.draft_edits}) != len(out.draft_edits) or \
            len(set(bodies)) != len(out.draft_edits) + len({d["body_id"] for d in (doc.get("drafts") or [])}):
        raise ManifestError(f"{name}: a body's draft is edited twice")
    changed = {(int(e["bom_id"]), e["field"]) for e in doc.get("changes") or []}
    raw = doc.get("unchanged") or []
    for i, e in enumerate(raw if isinstance(raw, list) else [raw]):
        where, kind = f"{name} unchanged entry {i + 1}", "bom" if isinstance(e, dict) and "bom_id" in e else "material"
        if not isinstance(e, dict) or set(e) != {f"{kind}_id", "values"} or not isinstance(e[f"{kind}_id"], int):
            raise ManifestError(f"{where}: needs exactly bom_id or material_id, and values")
        vals = _values(e["values"], REMOVE_VALUES if kind == "bom" else MATERIAL_VALUES, where)
        if {(e[f"{kind}_id"], k) for k in vals} & changed if kind == "bom" else e["material_id"] in ids:
            raise ManifestError(f"{where}: this manifest changes it")
        out.unchanged.append((kind, e[f"{kind}_id"], vals))
    gone = {r.bom_id for r in out.removals} & {b for b, _f in changed}
    if gone:
        raise ManifestError(f"{name}: line(s) {sorted(gone)} are both changed and removed")
    return out


def edit_draft(payload: str, e: DraftEdit) -> str:
    """The stored draft with this edit made, written back the way the app stores it (json.dumps). Every node and rule
    named must be there exactly as expected; the result must hash to the manifest's new_sha256."""
    draft = json.loads(payload)
    nodes, bad = draft.get("nodes") or {}, []
    for nid, old, new in e.flag_values:
        n = nodes.get(nid)
        if not n or n.get("type") != "flag" or int(n.get("flagValue") or 0) != old:
            bad.append(f"node {nid} is not a flag at {old}")
        else:
            n["flagValue"] = new
    for nid in e.remove_nodes:
        n = nodes.get(nid)
        holders = [lst for lst in [draft.get("rootIds") or []] + [x.get("childIds") or [] for x in nodes.values()]
                   if nid in lst]
        if not n or n.get("type") != "flag" or n.get("childIds") or len(holders) != 1 or holders[0].count(nid) != 1:
            bad.append(f"node {nid} is not a single childless flag")
            continue
        holders[0].remove(nid)
        del nodes[nid]
    for rid in e.remove_rules:
        if rid not in (draft.get("itemRules") or {}):
            bad.append(f"no rule copy for line {rid}")
        else:
            del draft["itemRules"][rid]
    out = json.dumps(draft)
    if not bad and _sha(out) != e.new_sha256:
        bad.append(f"the edited draft hashes to {_sha(out)[:12]}, the manifest says {e.new_sha256[:12]}")
    if bad:
        raise GuardMismatch([f"{e.key}: {b}" for b in bad])
    return out


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def manifest_note(path: Path) -> str:
    """The manifest's own top-level `note:` (journaled), else the v1.58 batch note."""
    import yaml
    doc = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    note = doc.get("note") if isinstance(doc, dict) else None
    return str(note) if note else BATCH_NOTE


def check_equivalences(changes: list[Change], global_vars: dict) -> list[str]:
    """Every `equal_at` entry: current and new formula agree at those dims."""
    from app.formula_engine import build_geometry, evaluate_formula
    bad = []
    for c in changes:
        if not c.equal_at:
            continue
        ctx = build_geometry(c.equal_at)
        variables = {**global_vars, **(c.vars or {})}
        unknown: list = []
        a = evaluate_formula(c.current, ctx, variables, _unknown=unknown)
        b = evaluate_formula(c.new, ctx, variables, _unknown=unknown)
        if unknown:
            bad.append(f"{c.key}: unresolved token(s) {sorted(set(unknown))} in the equivalence check")
        elif abs(a - b) > EQUAL_TOL:
            bad.append(f"{c.key}: at {c.equal_at} current={a!r} new={b!r}")
    return bad


# ── database ────────────────────────────────────────────────────────────────

def assert_target(target: str) -> str:
    from app.config import settings
    from app.db_guard import resolve_db_name
    name = resolve_db_name(settings.DATABASE_URL)
    want = TARGETS[target]
    ok = name.endswith("_test") if want is None else name == want
    if not ok:
        raise SystemExit(f"REFUSED: --target {target} expects database "
                         f"{want or '*_test'!r} but DATABASE_URL resolves to {name!r}")
    return name


def _jsonable(v):
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    return v


def _fetch_rows(conn, bom_ids) -> dict[int, dict]:
    import sqlalchemy as sa
    if not bom_ids:
        return {}
    res = conn.execute(sa.text("""
        SELECT b.*, t.name AS _trailer_name, m.name AS _material_name
          FROM bill_of_materials b
          LEFT JOIN trailer_types t ON t.id = b.trailer_type_id
          LEFT JOIN materials m ON m.id = b.material_id
         WHERE b.id = ANY(:ids)"""), {"ids": sorted(set(bom_ids))}).mappings().all()
    return {r["id"]: dict(r) for r in res}


def _global_vars(conn) -> dict:
    import sqlalchemy as sa
    return {r[0]: r[1] for r in conn.execute(sa.text("SELECT name, value FROM global_variables"))}


def _line_names(changes: list[Change], extras: Extras | None, rows: dict[int, dict]) -> dict[int, set]:
    """bom_id -> the material names it may carry once this manifest is applied (its record renamed, or another one)."""
    renamed = {m.material_id: m.name for m in (extras.materials if extras else []) if m.action == "update"}
    out: dict[int, set] = {}
    for bid, r in rows.items():
        moved = next((c.new for c in changes if c.bom_id == bid and c.field == MATERIAL_FIELD), None)
        if moved:
            out[bid] = {moved["name"]}
        elif r["material_id"] in renamed:
            out[bid] = {renamed[r["material_id"]]}
    return out


def build_plan(conn, changes: list[Change], extras: Extras | None = None) -> Plan:
    """Read the lines and sort every change into todo / done. Raises
    GuardMismatch (listing EVERY problem) if any line is not where the manifest
    says it is — identity or value."""
    rows = _fetch_rows(conn, [c.bom_id for c in changes])
    plan = Plan(rows=rows)
    problems: list[str] = []
    after = _line_names(changes, extras, rows)
    for c in changes:
        r = rows.get(c.bom_id)
        if r is None:
            problems.append(f"{c.key}: line not found")
            continue
        ident = {"body_id": (r["trailer_type_id"] == c.body_id, r["trailer_type_id"]),
                 "body": (r["_trailer_name"] in (c.bodies or (c.body,)), r["_trailer_name"]),
                 "line": (r["_material_name"] in {c.line} | after.get(c.bom_id, set()), r["_material_name"])}
        if c.field != SECTION_FIELD:      # a section move guards the section as its VALUE (both columns)
            ident["section"] = (r["bom_section"] == c.section, r["bom_section"])
        wrong = [f"{k} is {have!r}" for k, (ok, have) in ident.items() if not ok]
        if wrong:
            problems.append(f"{c.key}: identity mismatch — " + ", ".join(wrong))
            continue
        have = _value(r, c.field)
        if c.field == MATERIAL_FIELD:
            # the number decides (the record may be renamed by this same manifest); a record still to be created has none
            is_now = have["id"] == c.current["id"]
            is_new = have["id"] == c.new["id"] if c.new["id"] is not None else not is_now and have["name"] == c.new["name"]
        else:
            is_now, is_new = _same(c.field, have, c.current), _same(c.field, have, c.new)
        if is_now:
            plan.todo.append(c)
        elif is_new:
            plan.done.append(c)
        else:
            problems.append(f"{c.key}: GUARD — found {have!r}, manifest expects {c.current!r} (new {c.new!r})")
    problems += _target_section_problems(conn, [c for c in changes if c.field == SECTION_FIELD])
    if extras:
        problems += _plan_removals(conn, plan, extras.removals)
        problems += _plan_materials(conn, plan, extras.materials, changes)
        problems += _plan_draft_edits(conn, plan, extras.draft_edits)
        held = {"bom": _fetch_rows(conn, [i for k, i, _v in extras.unchanged if k == "bom"]),
                "material": _material_rows(conn, [i for k, i, _v in extras.unchanged if k == "material"])}
        for kind, i, vals in extras.unchanged:
            wrong = _mismatch(held[kind][i], vals) if i in held[kind] else ["not found"]
            if wrong:
                problems.append(f"{kind} {i}: GUARD (this manifest does not change it) — " + ", ".join(wrong))
    if problems:
        raise GuardMismatch(problems)
    return plan


def _mismatch(row: dict, want: dict) -> list[str]:
    """Every column of `want` the row does not hold exactly."""
    return [f"{k} is {row[k]!r}, not {v!r}" for k, v in want.items() if not _same(k, row[k], v)]


def _referring(conn, table: str, ids: list[int]) -> dict[int, list[str]]:
    """id -> the rows of OTHER tables that refer to it by a foreign key (history excepted)."""
    import sqlalchemy as sa
    if not ids:
        return {}
    out: dict[int, list[str]] = {}
    for src, col in conn.execute(sa.text("""
            SELECT c.conrelid::regclass::text, a.attname FROM pg_constraint c
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
             WHERE c.contype = 'f' AND c.confrelid = to_regclass(:t) GROUP BY 1, 2 ORDER BY 1, 2"""), {"t": table}).all():
        short = src.split(".")[-1].strip('"')
        if short in HISTORY_TABLES or (short, col) == ("bill_of_materials", "material_id"):
            continue                                   # the lines on a material are guarded by `used_by`
        for i, n in conn.execute(sa.text(f'SELECT "{col}", count(*) FROM {src} WHERE "{col}" = ANY(:i) GROUP BY 1'),
                                 {"i": ids}).all():
            out.setdefault(i, []).append(f"{short}.{col} x{n}")
    return out


def _plan_removals(conn, plan: Plan, removals: list[Removal]) -> list[str]:
    """A line still there at its guard -> todo; gone -> done. Anything that refers to it -> a problem. A line with a
    price history cannot go either: the history row's foreign key holds it."""
    import sqlalchemy as sa
    if not removals:
        return []
    ids, problems = [r.bom_id for r in removals], []
    rows, refs = _fetch_rows(conn, ids), _referring(conn, "bill_of_materials", ids)
    for i, n in conn.execute(sa.text("SELECT bom_id, count(*) FROM bom_override_history WHERE bom_id = ANY(:i) GROUP BY 1"),
                             {"i": ids}).all():
        refs.setdefault(i, []).append(f"bom_override_history.bom_id x{n}")
    for r in removals:
        row = rows.get(r.bom_id)
        if row is None:
            plan.rem_done.append(r)
            continue
        wrong = [f"{k} is {have!r}" for k, want, have in
                 (("body_id", r.body_id, row["trailer_type_id"]), ("body", r.body, row["_trailer_name"]),
                  ("section", r.section, row["bom_section"]), ("line", r.line, row["_material_name"])) if want != have]
        wrong += _mismatch(row, r.current)
        if wrong:
            problems.append(f"{r.key}: GUARD — " + ", ".join(wrong))
        if refs.get(r.bom_id):
            problems.append(f"{r.key}: still referred to by {', '.join(refs[r.bom_id])}")
        plan.rows[r.bom_id] = row
        plan.rem_todo.append(r)
    return problems


def _material_rows(conn, ids) -> dict[int, dict]:
    import sqlalchemy as sa
    return {r["id"]: dict(r) for r in conn.execute(sa.text("SELECT * FROM materials WHERE id = ANY(:i)"),
                                                   {"i": sorted(set(ids))}).mappings()}


def _users(conn, mid: int) -> set[int]:
    import sqlalchemy as sa
    return set(conn.execute(sa.text("SELECT id FROM bill_of_materials WHERE material_id = :m"), {"m": mid}).scalars())


def _plan_materials(conn, plan: Plan, materials: list[MaterialChange], changes: list[Change]) -> list[str]:
    import sqlalchemy as sa
    if not materials:
        return []
    ids, problems = [m.material_id for m in materials if m.material_id is not None], []
    rows, refs = _material_rows(conn, ids), _referring(conn, "materials", ids)
    plan.mat_rows = dict(rows)
    leaving = {c.bom_id for c in changes if c.field == MATERIAL_FIELD} | {r.bom_id for r in plan.rem_todo}
    for m in materials:
        if m.action == "create":
            same = conn.execute(sa.text("SELECT * FROM materials WHERE is_active AND upper(trim(name)) = upper(:n) "
                                        "ORDER BY id"), {"n": m.name}).mappings().all()
            if not same:
                plan.mat_todo.append(m)
            elif len(same) == 1 and not _mismatch(same[0], m.new) and _users(conn, same[0]["id"]) == set(m.used_by):
                plan.mat_rows[same[0]["id"]] = dict(same[0])
                plan.mat_done.append(m)
            else:
                problems.append(f"{m.key}: GUARD — an active record already has this name: "
                                + ", ".join(f"{r['id']} at {r['price_per_unit']!r}" for r in same))
            continue
        row = rows.get(m.material_id)
        if row is None:
            problems.append(f"{m.key}: material not found")
        elif not _mismatch(row, m.current):
            stay = sorted(_users(conn, m.material_id) - leaving - set(m.used_by))
            if stay:
                problems.append(f"{m.key}: {len(stay)} line(s) this manifest does not change are on this record: {stay[:10]}")
            if refs.get(m.material_id):
                problems.append(f"{m.key}: still referred to by {', '.join(refs[m.material_id])}")
            plan.mat_todo.append(m)
        elif not _mismatch(row, {**m.current, **m.new}):
            plan.mat_done.append(m)
        else:
            problems.append(f"{m.key}: GUARD — " + ", ".join(_mismatch(row, m.current)))
    return problems


def _plan_draft_edits(conn, plan: Plan, edits: list[DraftEdit]) -> list[str]:
    import sqlalchemy as sa
    problems = []
    for e in edits:
        name = conn.execute(sa.text("SELECT name FROM trailer_types WHERE id = :t"), {"t": e.body_id}).scalar()
        payload = conn.execute(sa.text("SELECT payload FROM configurator_drafts WHERE trailer_type_id = :t"),
                               {"t": e.body_id}).scalar()
        if name != e.body or payload is None:
            problems.append(f"{e.key}: " + (f"body {e.body_id} is {name!r}" if name != e.body else "the body has no draft"))
        elif _sha(payload) == e.current_sha256:
            try:
                edit_draft(payload, e)                  # a manifest that cannot be applied is refused in the dry-run
            except GuardMismatch as g:
                problems += g.problems
                continue
            plan.drafts[e.body_id] = payload
            plan.edit_todo.append(e)
        elif _sha(payload) == e.new_sha256:
            plan.edit_done.append(e)
        else:
            problems.append(f"{e.key}: GUARD — the draft was saved since the manifest was made (sha256 "
                            f"{_sha(payload)[:12]}, expected {e.current_sha256[:12]})")
    return problems


def _value(row: dict, field_name: str):
    """A line's current value for a manifest field — a section is the pair of columns."""
    if field_name == SECTION_FIELD:
        return {"id": row["bom_section_id"], "name": row["bom_section"]}
    if field_name == MATERIAL_FIELD:
        return {"id": row["material_id"], "name": row["_material_name"]}
    return row[field_name]


def _target_section_problems(conn, moves: list[Change]) -> list[str]:
    """Every section a move points at must exist under exactly that id AND name."""
    import sqlalchemy as sa
    if not moves:
        return []
    have = dict(conn.execute(sa.text("SELECT id, name FROM bom_sections WHERE id = ANY(:i)"),
                             {"i": sorted({c.new["id"] for c in moves})}).all())
    return [f"{c.key}: target section {c.new['id']} is {have.get(c.new['id'])!r}, manifest says {c.new['name']!r}"
            for c in moves if have.get(c.new["id"]) != c.new["name"]]


def build_draft_plan(conn, plan: Plan, drafts: list[DraftChange]) -> None:
    """Sort every draft change into plan.draft_todo / draft_done; GuardMismatch lists every problem."""
    import sqlalchemy as sa
    from app.services.sections import draft_category_count
    if not drafts:
        return
    ids = sorted({d.body_id for d in drafts})
    rows = dict(conn.execute(sa.text("SELECT trailer_type_id, payload FROM configurator_drafts "
                                     "WHERE trailer_type_id = ANY(:t)"), {"t": ids}).all())
    names = dict(conn.execute(sa.text("SELECT id, name FROM trailer_types WHERE id = ANY(:t)"), {"t": ids}).all())
    problems = []
    for d in drafts:
        if names.get(d.body_id) != d.body:
            problems.append(f"{d.key}: body {d.body_id} is {names.get(d.body_id)!r}")
            continue
        payload = rows.get(d.body_id)
        if payload is None:
            problems.append(f"{d.key}: the body has no draft")
            continue
        plan.drafts[d.body_id] = payload
        n_old, n_new = draft_category_count(payload, d.old_key), draft_category_count(payload, d.new_key)
        if (n_old, n_new) == (d.nodes, 0):
            plan.draft_todo.append(d)
        elif (n_old, n_new) == (0, d.nodes):
            plan.draft_done.append(d)
        else:
            problems.append(f"{d.key}: GUARD — the draft has {n_old} node(s) keyed old and {n_new} keyed new; "
                            f"the manifest expects {d.nodes} / 0 (or 0 / {d.nodes} once applied)")
    if problems:
        raise GuardMismatch(problems)


def unused_after_problems(conn, section_ids: list[int], plan: Plan) -> list[str]:
    """`expect_unused_after`: once THIS manifest is fully applied, no line and no draft may name those sections.
    Every line / draft still naming them must be pending in this plan — anything else is a STOP."""
    import sqlalchemy as sa
    from app.services.sections import draft_category_count
    if not section_ids:
        return []
    secs = dict(conn.execute(sa.text("SELECT id, name FROM bom_sections WHERE id = ANY(:i)"),
                             {"i": section_ids}).all())
    problems = [f"expect_unused_after: section {i} does not exist" for i in section_ids if i not in secs]
    moving = {c.bom_id for c in plan.todo if c.field == SECTION_FIELD}
    rekeying = {(d.body_id, d.old_key.strip().upper()) for d in plan.draft_todo}
    drafts = conn.execute(sa.text("SELECT trailer_type_id, payload FROM configurator_drafts")).all()
    for sid, name in sorted(secs.items()):
        lines = conn.execute(sa.text("SELECT id, trailer_type_id FROM bill_of_materials "
                                     "WHERE bom_section_id = :i OR bom_section = :n ORDER BY id"),
                             {"i": sid, "n": name}).all()
        stay = [f"bom {b} (body {t})" for b, t in lines if b not in moving]
        if stay:
            problems.append(f"expect_unused_after: section {sid} {name!r} would still be used by "
                            f"{len(stay)} line(s) this manifest does not move: {', '.join(stay[:10])}")
        named = [t for t, p in drafts
                 if draft_category_count(p, name) and (t, name.strip().upper()) not in rekeying]
        if named:
            problems.append(f"expect_unused_after: section {sid} {name!r} would still be named by the draft of "
                            f"body {', '.join(str(t) for t in named)}")
    return problems


def apply_plan(conn, plan: Plan, *, target: str, dbname: str, manifest_sha: str,
               batch: datetime | None = None, note: str = BATCH_NOTE) -> dict:
    """Write plan.todo on `conn` (the caller owns the transaction). Returns the journal."""
    import sqlalchemy as sa
    batch = batch or datetime.now(timezone.utc)
    touched = sorted({c.bom_id for c in plan.todo})
    journal = {"tool": "audit_pricing_corrections", "note": note, "batch_at": batch.isoformat(),
               "target": target, "database": dbname, "manifest_sha256": manifest_sha,
               "changes": [], "before_rows": {}, "override_history_ids": []}
    for bid in touched:
        journal["before_rows"][str(bid)] = _plain(plan.rows[bid])
    created = _apply_materials(conn, plan, journal, batch) if plan.mat_todo else {}
    for c in plan.todo:
        r = plan.rows[c.bom_id]
        if c.field == PRICE_FIELD:
            conn.execute(sa.text("UPDATE bill_of_materials SET unit_price_override=:v, price_updated_at=:now "
                                 "WHERE id=:i"), {"v": c.new, "now": batch, "i": c.bom_id})
            ohid = conn.execute(sa.text("""
                INSERT INTO bom_override_history
                    (bom_id, material_id, trailer_type_id, trailer_type_name, material_name,
                     old_price, new_price, changed_at, batch_at)
                VALUES (:b, :m, :t, :tn, :mn, :o, :n, :now, :now) RETURNING id"""),
                {"b": c.bom_id, "m": r["material_id"], "t": r["trailer_type_id"],
                 "tn": r["_trailer_name"], "mn": r["_material_name"],
                 "o": c.current, "n": c.new, "now": batch}).scalar()
            journal["override_history_ids"].append(ohid)
        elif c.field == SECTION_FIELD:
            conn.execute(sa.text("UPDATE bill_of_materials SET bom_section_id=:s, bom_section=:n WHERE id=:i"),
                         {"s": c.new["id"], "n": c.new["name"], "i": c.bom_id})
        elif c.field == MATERIAL_FIELD:
            mid = c.new["id"] if c.new["id"] is not None else created.get(c.new["name"])
            if mid is None:
                raise GuardMismatch([f"{c.key}: no record {c.new['name']!r} was created for it"])
            conn.execute(sa.text("UPDATE bill_of_materials SET material_id=:m WHERE id=:i"), {"m": mid, "i": c.bom_id})
            c = replace(c, new={"id": mid, "name": c.new["name"]})       # the journal names the record it really used
        else:
            conn.execute(sa.text(f"UPDATE bill_of_materials SET {c.field}=:v WHERE id=:i"),
                         {"v": c.new, "i": c.bom_id})
        journal["changes"].append({"finding": c.finding, "bom_id": c.bom_id, "body": c.body,
                                   "section": c.section, "line": c.line, "field": c.field,
                                   "before": c.current, "after": c.new})
    if plan.draft_todo:
        from app.services.sections import rewrite_draft_key
        journal["drafts"] = []
        for body_id in sorted({d.body_id for d in plan.draft_todo}):
            before = plan.drafts[body_id]
            payload = before
            for d in [x for x in plan.draft_todo if x.body_id == body_id]:
                status, new_payload, n = rewrite_draft_key(payload, d.old_key, d.new_key)
                if status != "rewritten" or n != d.nodes:       # the plan's guard said otherwise: never write
                    raise GuardMismatch([f"{d.key}: the A2 rule answered {status!r} ({n} node(s))"])
                payload = new_payload
                journal["changes"].append({"finding": d.finding, "draft_body_id": body_id, "body": d.body,
                                           "field": "draft_key", "before": d.old_key, "after": d.new_key,
                                           "nodes": n})
            conn.execute(sa.text("UPDATE configurator_drafts SET payload=:p WHERE trailer_type_id=:t"),
                         {"p": payload, "t": body_id})
            journal["drafts"].append({"body_id": body_id, "before_payload": before,
                                      "after_sha256": hashlib.sha256(payload.encode("utf-8")).hexdigest()})
    for e in plan.edit_todo:
        payload = edit_draft(plan.drafts[e.body_id], e)
        conn.execute(sa.text("UPDATE configurator_drafts SET payload=:p WHERE trailer_type_id=:t"),
                     {"p": payload, "t": e.body_id})
        journal.setdefault("drafts", []).append({"body_id": e.body_id, "before_payload": plan.drafts[e.body_id],
                                                 "after_sha256": _sha(payload)})
        journal["changes"].append({"finding": e.finding, "draft_body_id": e.body_id, "body": e.body,
                                   "field": "draft_edit", "before": e.current_sha256, "after": e.new_sha256})
    for r in plan.rem_todo:
        if conn.execute(sa.text("DELETE FROM bill_of_materials WHERE id=:i"), {"i": r.bom_id}).rowcount != 1:
            raise GuardMismatch([f"{r.key}: the line went while this ran"])
        journal.setdefault("removed_rows", []).append(_plain(plan.rows[r.bom_id]))
        journal["changes"].append({"finding": r.finding, "removed_bom_id": r.bom_id, "body": r.body,
                                   "section": r.section, "line": r.line, "field": "removed"})
    return journal


def _plain(row: dict) -> dict:
    """A full table row as the journal keeps it (the joined display names left out)."""
    return {k: _jsonable(v) for k, v in row.items() if not k.startswith("_")}


def _apply_materials(conn, plan: Plan, journal: dict, batch: datetime) -> dict[str, int]:
    """Create / update / retire the records, as the materials screen does: last_updated moves, a price change leaves a
    price_history row. Returns name -> id of the created ones."""
    import sqlalchemy as sa
    now, created = batch.astimezone(timezone.utc).replace(tzinfo=None), {}
    journal["materials"], journal["price_history_ids"] = [], []
    for m in plan.mat_todo:
        if m.action == "create":
            vals = {**m.new, "is_active": True, "last_updated": now}
            mid = conn.execute(sa.text(f"INSERT INTO materials ({', '.join(vals)}) VALUES "
                                       f"({', '.join(':' + k for k in vals)}) RETURNING id"), vals).scalar_one()
            created[m.name] = mid
            before = None
        else:
            mid, before = m.material_id, _plain(plan.mat_rows[m.material_id])
            vals = {**m.new, "last_updated": now}
            conn.execute(sa.text(f"UPDATE materials SET {', '.join(f'{k}=:{k}' for k in vals)} WHERE id=:id"),
                         {**vals, "id": mid})
            if "price_per_unit" in m.new:
                journal["price_history_ids"].append(conn.execute(sa.text(
                    "INSERT INTO price_history (material_id, old_price, new_price, changed_date, changed_by) "
                    "VALUES (:m, :o, :n, :now, :by) RETURNING id"),
                    {"m": mid, "o": m.current["price_per_unit"], "n": m.new["price_per_unit"], "now": now,
                     "by": "audit_pricing_corrections"}).scalar_one())
        journal["materials"].append({"finding": m.finding, "action": m.action, "id": mid, "before_row": before,
                                     "after": _plain(_material_rows(conn, [mid])[mid])})
    return created


def hold_writers(conn) -> None:
    """Keep everyone else from WRITING the tables the guards read until this transaction ends (reading goes on), so a
    guard that passed is still true when the write happens. Waits up to 10 s for a save in progress."""
    import sqlalchemy as sa
    from sqlalchemy.exc import OperationalError
    conn.execute(sa.text("SET LOCAL lock_timeout = '10s'"))
    try:
        conn.execute(sa.text("LOCK TABLE materials, bill_of_materials, configurator_drafts, bom_override_history "
                             "IN SHARE ROW EXCLUSIVE MODE"))
    except OperationalError:
        raise GuardMismatch(["someone else is saving to the price or settings tables right now: try again in a minute"])


def verify_applied(conn, changes: list[Change], extras: Extras) -> None:
    """Re-read everything inside the apply's own transaction: all of it at its new value, and each record used by
    exactly the lines the manifest lists. GuardMismatch -> the caller rolls back."""
    p = build_plan(conn, changes, extras)
    problems = [f"{x.key}: still to apply after the apply" for x in [*p.todo, *p.mat_todo, *p.rem_todo, *p.edit_todo]]
    for m in extras.materials:
        mid = m.material_id or next((i for i, r in p.mat_rows.items() if r["name"] == m.name and r["is_active"]
                                     and m.action == "create"), None)
        have = _users(conn, mid) if mid else set()
        if have != set(m.used_by):
            problems.append(f"{m.key}: used by lines {sorted(have)}, the manifest says {sorted(m.used_by)}")
    if problems:
        raise GuardMismatch(problems)


def revert_journal(conn, journal: dict) -> dict:
    """Put every touched line back column for column; delete the history rows.
    Refuses (GuardMismatch) if a line no longer carries the journal's after-value."""
    import sqlalchemy as sa
    bids = [int(b) for b in journal["before_rows"]]
    rows = _fetch_rows(conn, bids)
    problems = []
    for ch in journal["changes"]:
        if "bom_id" not in ch:            # a draft entry — checked below, by the whole payload
            continue
        r = rows.get(ch["bom_id"])
        if r is None:
            problems.append(f"bom {ch['bom_id']}: line not found")
        elif (_value(r, ch["field"])["id"] != ch["after"]["id"] if ch["field"] == MATERIAL_FIELD
              else not _same(ch["field"], _value(r, ch["field"]), ch["after"])):
            problems.append(f"bom {ch['bom_id']} .{ch['field']}: found {_value(r, ch['field'])!r}, "
                            f"journal applied {ch['after']!r} — moved since the apply")
    for dj in journal.get("drafts") or []:
        have = conn.execute(sa.text("SELECT payload FROM configurator_drafts WHERE trailer_type_id=:t"),
                            {"t": dj["body_id"]}).scalar()
        if have is None or hashlib.sha256(have.encode("utf-8")).hexdigest() != dj["after_sha256"]:
            problems.append(f"draft of body {dj['body_id']}: changed since the apply (or gone)")
    problems += _revert_problems(conn, journal)
    hist = journal.get("override_history_ids") or []
    if hist:
        have = {r[0] for r in conn.execute(sa.text("SELECT id FROM bom_override_history WHERE id = ANY(:ids)"),
                                           {"ids": hist})}
        for h in hist:
            if h not in have:
                problems.append(f"bom_override_history {h}: missing")
    if problems:
        raise GuardMismatch(problems)
    for bid, before in journal["before_rows"].items():
        stamp = before["price_updated_at"]
        conn.execute(sa.text("UPDATE bill_of_materials SET formula_expression=:f, unit_price_override=:o, "
                             "body_option_default=:d, bom_conditions=:c, price_updated_at=:p, "
                             "bom_section_id=:si, bom_section=:sn, material_id=:m WHERE id=:i"),
                     {"f": before["formula_expression"], "o": before["unit_price_override"],
                      "d": before["body_option_default"], "c": before["bom_conditions"],
                      "p": datetime.fromisoformat(stamp) if stamp else None,
                      "si": before["bom_section_id"], "sn": before["bom_section"], "m": before["material_id"],
                      "i": int(bid)})
    for dj in journal.get("drafts") or []:
        conn.execute(sa.text("UPDATE configurator_drafts SET payload=:p WHERE trailer_type_id=:t"),
                     {"p": dj["before_payload"], "t": dj["body_id"]})
    if hist:
        conn.execute(sa.text("DELETE FROM bom_override_history WHERE id = ANY(:ids)"), {"ids": hist})
    _revert_records(conn, journal)
    return {"reverted_at": datetime.now(timezone.utc).isoformat(), "journal_batch_at": journal["batch_at"],
            "lines": len(journal["before_rows"]), "override_history_deleted": len(hist),
            "drafts": len(journal.get("drafts") or []), "materials": len(journal.get("materials") or []),
            "removed_lines": len(journal.get("removed_rows") or [])}


def _revert_problems(conn, journal: dict) -> list[str]:
    """Every record still as the apply left it, every removed line still gone, no new user of a created record."""
    problems, mats = [], journal.get("materials") or []
    rows = _material_rows(conn, [m["id"] for m in mats])
    ours = {int(b) for b in journal["before_rows"]}
    for m in mats:
        row = rows.get(m["id"])
        wrong = [k for k, v in m["after"].items() if row is None or _jsonable(row[k]) != v]
        if wrong:
            problems.append(f"material {m['id']} {m['after']['name']!r}: " + ("gone" if row is None else
                            f"{', '.join(wrong)} moved since the apply"))
        elif m["action"] == "create" and _users(conn, m["id"]) - ours:
            problems.append(f"material {m['id']} {m['after']['name']!r}: line(s) {sorted(_users(conn, m['id']) - ours)[:10]} "
                            "use it since the apply")
    back = [r["id"] for r in journal.get("removed_rows") or []]
    for i in sorted(_fetch_rows(conn, back)):
        problems.append(f"bom {i}: a line has this number again")
    return problems


def _revert_records(conn, journal: dict) -> None:
    """Put the removed lines and the records back, then prove it: every touched row equals its before-row."""
    import sqlalchemy as sa
    removed, mats = journal.get("removed_rows") or [], journal.get("materials") or []
    if not removed and not mats:
        return
    stamps = set(conn.execute(sa.text("SELECT table_name || '.' || column_name FROM information_schema.columns "
                                      "WHERE table_schema = current_schema() AND data_type LIKE 'timestamp%' "
                                      "AND table_name IN ('materials', 'bill_of_materials')")).scalars())

    def typed(table: str, row: dict) -> dict:
        return {k: datetime.fromisoformat(v) if v and f"{table}.{k}" in stamps else v for k, v in row.items()}

    for row in removed:
        conn.execute(sa.text(f"INSERT INTO bill_of_materials ({', '.join(row)}) VALUES "
                             f"({', '.join(':' + k for k in row)})"), typed("bill_of_materials", row))
    if journal.get("price_history_ids"):
        conn.execute(sa.text("DELETE FROM price_history WHERE id = ANY(:i)"), {"i": journal["price_history_ids"]})
    for m in mats:
        if m["action"] == "create":
            conn.execute(sa.text("DELETE FROM materials WHERE id = :i"), {"i": m["id"]})
        else:
            row = m["before_row"]
            conn.execute(sa.text(f"UPDATE materials SET {', '.join(f'{k}=:{k}' for k in row if k != 'id')} WHERE id=:id"),
                         typed("materials", row))
    before = {int(b): r for b, r in journal["before_rows"].items()} | {r["id"]: r for r in removed}
    now = {i: _plain(r) for i, r in _fetch_rows(conn, list(before)).items()}
    then = {m["id"]: m["before_row"] for m in mats if m["before_row"]}
    have = {i: _plain(r) for i, r in _material_rows(conn, [m["id"] for m in mats]).items()}
    problems = [f"line {i} is not back as it was" for i in before if now.get(i) != before[i]]
    problems += [f"material {i} is not back as it was" for i in set(then) | set(have) if have.get(i) != then.get(i)]
    if problems:
        raise GuardMismatch(problems)


# ── report ───────────────────────────────────────────────────────────────────

def _fmt(v) -> str:
    return "null" if v is None else repr(v)


def print_plan(plan: Plan, changes: list[Change]) -> None:
    by_finding: dict[str, list[str]] = {}
    for c in changes:
        state = "APPLY" if c in plan.todo else "done "
        by_finding.setdefault(c.finding, []).append(
            f"  {state} bom={c.bom_id:<6} {c.body} / {c.section} / {c.line}  .{c.field}\n"
            f"          {_fmt(c.current)}\n       -> {_fmt(c.new)}")
    for d in plan.draft_todo + plan.draft_done:
        state = "APPLY" if d in plan.draft_todo else "done "
        by_finding.setdefault(d.finding, []).append(
            f"  {state} draft of body {d.body_id} {d.body}: {d.nodes} category node(s)\n"
            f"          {d.old_key!r}\n       -> {d.new_key!r}")
    for m in plan.mat_todo + plan.mat_done:
        state = "APPLY" if m in plan.mat_todo else "done "
        by_finding.setdefault(m.finding, []).append(
            f"  {state} {m.action} material {m.material_id or '(new)'} {m.current.get('name', m.name)!r}"
            + "".join(f"\n          {k}: {_fmt(m.current.get(k))} -> {_fmt(v)}" for k, v in m.new.items())
            + (f"\n          on lines {sorted(m.used_by)}" if m.used_by else ""))
    for r in plan.rem_todo + plan.rem_done:
        state = "APPLY" if r in plan.rem_todo else "done "
        by_finding.setdefault(r.finding, []).append(f"  {state} remove line {r.bom_id} {r.body} / {r.section} / {r.line}")
    for e in plan.edit_todo + plan.edit_done:
        state = "APPLY" if e in plan.edit_todo else "done "
        by_finding.setdefault(e.finding, []).append(
            f"  {state} draft of body {e.body_id} {e.body}: "
            + "; ".join(filter(None, [e.remove_nodes and f"remove choices {', '.join(e.remove_nodes)}",
                                      e.remove_rules and f"remove rule copies {', '.join(e.remove_rules)}",
                                      e.flag_values and "opens on " + ", ".join(
                                          f"{n} {a}->{b}" for n, a, b in e.flag_values)])))
    for f in sorted(by_finding):
        print(f"── {f}")
        for line in by_finding[f]:
            print(line)


# ── main ─────────────────────────────────────────────────────────────────────

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="v1.58 costing-audit pricing corrections (manifest-driven)")
    ap.add_argument("--target", required=True, choices=sorted(TARGETS),
                    help="pins the database name: mirror=icb_prodmirror prod=icb_platform dev=icb test=*_test")
    ap.add_argument("--manifest", default=str(DEFAULT_MANIFEST))
    ap.add_argument("--apply", action="store_true", help="write (default: dry-run)")
    ap.add_argument("--revert", metavar="JOURNAL_JSON", help="undo one apply, byte-exact")
    ap.add_argument("--out-dir", default=".", help="where the journal is written (default: cwd)")
    a = ap.parse_args(argv)

    dbname = assert_target(a.target)
    from app.database import engine
    out_dir = Path(a.out_dir)

    if a.revert:
        jpath = Path(a.revert)
        journal = json.loads(jpath.read_text(encoding="utf-8"))
        if journal.get("database") != dbname:
            raise SystemExit(f"REFUSED: journal {jpath.name} was written on {journal.get('database')!r}, "
                             f"this is {dbname!r}")
        with engine.connect() as conn:
            try:
                hold_writers(conn)
                res = revert_journal(conn, journal)
            except GuardMismatch as g:
                conn.rollback()
                print("REVERT ABORTED — nothing written:")
                for p in g.problems:
                    print("  -", p)
                return 2
            conn.commit()
        rpath = out_dir / f"pricing_corrections_revert_{a.target}_{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}.json"
        out_dir.mkdir(parents=True, exist_ok=True)
        rpath.write_text(json.dumps({**res, "journal": jpath.name, "database": dbname}, indent=2), encoding="utf-8")
        print(f"REVERTED {jpath.name}: {res['lines']} lines restored, "
              f"{res['override_history_deleted']} bom_override_history rows deleted, "
              f"{res['drafts']} draft(s) restored"
              + (f", {res['materials']} material(s) and {res['removed_lines']} removed line(s) put back"
                 if journal.get("materials") or journal.get("removed_rows") else "")
              + f". Record: {rpath}")
        return 0

    changes, sha = load_manifest(Path(a.manifest))
    extras = load_extras(Path(a.manifest))
    print(f"database {dbname} (--target {a.target}); manifest {Path(a.manifest).name} sha256 {sha[:16]}…, "
          f"{len(changes)} entries")
    import sqlalchemy as sa
    # connect(): nothing is committed unless the apply path says so; leaving the
    # block rolls back. A dry-run is also READ ONLY, so on prod it cannot write.
    with engine.connect() as conn:
        if not a.apply:
            conn.execute(sa.text("SET TRANSACTION READ ONLY"))
        bad = check_equivalences(changes, _global_vars(conn))
        if bad:
            print("ABORT — an equal_at check failed (manifest mistake); nothing written:")
            for b in bad:
                print("  -", b)
            return 2
        try:
            if a.apply:
                hold_writers(conn)
            plan = build_plan(conn, changes, extras)
            build_draft_plan(conn, plan, load_drafts(Path(a.manifest)))
        except GuardMismatch as g:
            print(f"ABORT — {len(g.problems)} guard mismatch(es); the database is not where the manifest "
                  f"says. Nothing written:")
            for p in g.problems:
                print("  -", p)
            return 2
        print_plan(plan, changes)
        n_todo = plan.n_todo
        # the plan line counts LINE changes, as it always has (the kits match it); drafts get their own line
        print(f"\n{len(plan.todo)} to apply, {len(plan.done)} already applied.")
        if plan.draft_todo or plan.draft_done:
            print(f"drafts: {len(plan.draft_todo)} to apply, {len(plan.draft_done)} already applied.")
        for what, todo, done in (("materials", plan.mat_todo, plan.mat_done), ("removed lines", plan.rem_todo, plan.rem_done),
                                 ("draft edits", plan.edit_todo, plan.edit_done)):
            if todo or done:
                print(f"{what}: {len(todo)} to apply, {len(done)} already applied.")
        unused = load_expect_unused(Path(a.manifest))
        bad = unused_after_problems(conn, unused, plan)
        if bad:
            print("STOP — after this manifest a section that must end up unused would still be named. "
                  "Nothing written:")
            for b in bad:
                print("  -", b)
            return 2
        if unused:
            print(f"expect_unused_after {unused}: no other line or draft names them — "
                  + ("they are unused now." if not n_todo else "they are unused once this applies."))
        if not n_todo:
            print("nothing to apply.")
            return 0
        if not a.apply:
            print("(DRY RUN — nothing written. Re-run with --apply.)")
            return 0
        try:
            journal = apply_plan(conn, plan, target=a.target, dbname=dbname, manifest_sha=sha,
                                 note=manifest_note(Path(a.manifest)))
            if extras:
                verify_applied(conn, changes, extras)
        except GuardMismatch as g:
            conn.rollback()
            print("ABORT — the apply did not end where the manifest says; rolled back, nothing written:")
            for p in g.problems:
                print("  -", p)
            return 2
        out_dir.mkdir(parents=True, exist_ok=True)
        ts = datetime.fromisoformat(journal["batch_at"]).strftime("%Y%m%dT%H%M%SZ")
        jpath = out_dir / f"pricing_corrections_journal_{a.target}_{ts}.json"
        jpath.write_text(json.dumps(journal, indent=2, default=str), encoding="utf-8")
        try:
            conn.commit()
        except Exception:
            jpath.unlink(missing_ok=True)
            raise
    print(f"APPLIED {len(journal['changes'])} changes on {len(journal['before_rows'])} lines "
          f"({len(journal['override_history_ids'])} bom_override_history rows, "
          f"{len(journal.get('drafts') or [])} draft(s)"
          + (f", {len(journal.get('materials') or [])} material(s), {len(journal.get('removed_rows') or [])} line(s) removed"
             if extras else "") + f"). Journal: {jpath}")
    print(f"Undo: python tools/audit_pricing_corrections.py --target {a.target} --revert {jpath}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
