let lastRecordId = null;
// v1.49 (Michael, 19 Aug) — "the costing on screen was SAVED by this screen,
// just now". The save-once gate and the line lock key on THIS, not on
// lastRecordId. lastRecordId means "there is a saved record behind this screen",
// which is also true when a saved costing is opened for EDIT — where the lines
// must stay editable and Approve & Save must work, that being the entire point
// of Edit. Keying the lock on lastRecordId locked the Edit screen solid.
let justSavedHere = false;
let lastResult = null;
let lastCalcPayload = null;  // stored for approve
let lastResultPayload = null;  // v1.59.2 — the request lastResult was computed from

// ── AI Help action handlers (registered for the chat widget) ───────────────
// The help widget calls window.helpActionHandlers[<type>] when the user clicks
// an AI-suggested action button. We register highlight_bom_lines here because
// it needs page-specific DOM knowledge (the BOM result row markup).
window.helpActionHandlers = window.helpActionHandlers || {};
window.helpActionHandlers.highlight_bom_lines = function(params) {
  const area = document.getElementById('bom-area');
  if (!area) return false;
  const norm = s => String(s || '').toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const wantMats = (params.materials || []).map(norm).filter(Boolean);
  const wantCats = (params.categories || []).map(norm).filter(Boolean);
  if (!wantMats.length && !wantCats.length) return false;

  // The calculator has TWO render paths with different markup:
  //   1. Cost Calculator results table (after a calc runs):
  //      tr.calc-grp-row[data-material-name], grouped by
  //      tr.calc-grp-hdr[data-cat-name][data-cat-id], rows tagged
  //      data-cat-group=<gid>.
  //   2. Admin Body Templates / BOM editor list:
  //      .assembly-item[data-material-name] inside .parts-group >
  //      .parts-group-body, with title .parts-group-title.
  // We query both so highlight works on whichever view is currently rendered.

  // Collect rows from both layouts
  const calcRows  = Array.from(area.querySelectorAll('tr.calc-grp-row[data-material-name]'));
  const adminRows = Array.from(area.querySelectorAll('.assembly-item[data-material-name]'));
  const allRows = calcRows.concat(adminRows);
  const availableMaterials = allRows.map(r => norm(r.getAttribute('data-material-name')));

  // Collect categories: pair (normalised name → list of rows it covers).
  // Calculator: header row has data-cat-name + data-cat-id, body rows share
  // data-cat-group=<id>.
  const catBuckets = [];  // [{ name, rows: [] }]
  area.querySelectorAll('tr.calc-grp-hdr[data-cat-name][data-cat-id]').forEach(hdr => {
    const name = norm(hdr.getAttribute('data-cat-name'));
    const gid  = hdr.getAttribute('data-cat-id');
    if (!name || !gid) return;
    const rows = Array.from(area.querySelectorAll('tr.calc-grp-row[data-cat-group="' + CSS.escape(gid) + '"]'));
    catBuckets.push({ name, rows });
  });
  area.querySelectorAll('.parts-group').forEach(g => {
    const name = norm(g.querySelector('.parts-group-title')?.textContent);
    if (!name) return;
    const rows = Array.from(g.querySelectorAll('.assembly-item'));
    catBuckets.push({ name, rows });
  });
  const availableCats = catBuckets.map(b => b.name);

  const matched = new Set();

  if (wantMats.length) {
    allRows.forEach((row, i) => {
      const name = availableMaterials[i];
      if (!name) return;
      if (wantMats.some(w => {
        if (!w) return false;
        if (name === w || name.includes(w) || w.includes(name)) return true;
        const a = new Set(name.split(' ').filter(t => t.length >= 3));
        const b = (w.split(' ').filter(t => t.length >= 3));
        return b.filter(t => a.has(t)).length >= 2;
      })) matched.add(row);
    });
  }
  if (wantCats.length) {
    catBuckets.forEach(bucket => {
      if (wantCats.some(w => w && (bucket.name.includes(w) || w.includes(bucket.name)))) {
        bucket.rows.forEach(r => matched.add(r));
      }
    });
  }

  if (!matched.size) {
    try {
      console.warn('[helpActions] highlight_bom_lines: no matches', {
        wantedMaterials: wantMats, wantedCategories: wantCats,
        availableMaterials, availableCategories: availableCats,
      });
    } catch (_) {}
    if (window.toast) {
      if (!allRows.length) toast('No BOM is loaded yet — pick a body and run the calc, then click this again.', 'warn');
      else toast('Could not find those specific lines.', 'warn');
    }
    return true;
  }

  const matchedArr = Array.from(matched);
  // Expand any collapsed parent containers so the rows are actually visible.
  matchedArr.forEach(row => {
    const adminBody = row.closest && row.closest('.parts-group-body');
    if (adminBody && adminBody.style.display === 'none') adminBody.style.display = '';
    // Calc-side: rows may have inline style="display:none" when their header
    // is collapsed. Unhide and also flip the header chevron if needed.
    if (row.tagName === 'TR' && row.style.display === 'none') {
      row.style.display = '';
      const gid = row.getAttribute('data-cat-group');
      const hdr = gid ? area.querySelector('tr.calc-grp-hdr[data-cat-id="' + CSS.escape(gid) + '"]') : null;
      if (hdr) hdr.classList.remove('collapsed');
    }
  });
  matchedArr[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
  matchedArr.forEach(r => {
    r.classList.add('help-flash');
    setTimeout(() => r.classList.remove('help-flash'), 5100);
  });
  return true;
};

// ── AI Help context publishing ─────────────────────────────────────────────
// The Help chat widget reads window.helpContext on send so the assistant sees
// the actual live BOM (incl. unsaved drafts). Called from every place that
// updates lastResult.
function _publishHelpContext(result) {
  try {
    const sel = document.getElementById('trailer-select');
    const bodyName = sel ? (sel.selectedOptions[0]?.textContent || '').trim() : '';
    const prevBody = window.helpContext ? window.helpContext.body : null;
    window.helpContext = {
      page: 'calculator',
      body: bodyName || null,
      trailer_type_id: sel ? +sel.value || null : null,
      liveResult: result || null,
    };
    // Fire an event the AI audit panel listens for. `bodyChanged` lets it
    // decide whether to re-pick the sheet vs just re-run with the same one.
    try {
      window.dispatchEvent(new CustomEvent('helpcontext:updated', {
        detail: { body: bodyName || null, bodyChanged: (prevBody !== (bodyName || null)) },
      }));
    } catch (_) { /* CustomEvent unsupported — silent fallback */ }
  } catch (_) { /* never let this break the calculator */ }
}
let _singleSideMode = false; // admin-only: view one-side cost by clicking × N badge
let bomData = [];
// v2 trailers: cached configurator tree (groups + options + sections + flag
// groups) used to render the body-options panel as a tree instead of a flat
// list. Loaded once per trailer alongside the BOM; null on non-v2 trailers.
let configuratorTree = null;
// Tracks which trailer id we've already applied the configurator's persisted
// user state (cfg_user_state_<tid>) to. The override is a *seed* — applied
// once per trailer load. Re-rendering the tree (e.g. after a click) must NOT
// re-override, otherwise the user's clicks get clobbered back to the
// configurator's saved state on the next render and the tick boxes appear
// unresponsive.
let _cfgStateSeededForTrailer = null;
let _scrollToBomId = null;  // set before runCalc() to scroll to a specific BOM row after render
let lastBodyVars = {};        // {NAME_UPPER: value} — body variable values from last calculation
let lastFormulaLib = {};      // {name_lower: resolved_value} — formula library values
let lastGlobalVars = {};      // {Name: value} — global constants (e.g. Waste)
let trailerDefaults = {};
let allCustomers = [];
let calcTimer = null;
let priceOverrides = {};  // bomId (string) → { newPrice, originalPrice, materialId }
// RT13 — "Edit quantity for this quote": bomId (string) → { qty, reason }. The typed number IS the quantity costed (no
// waste, no section multiplier); the server checks it (0 or more, reason 5+) and marks the line (qty_override,
// qty_calculated, qty_override_reason), which is what the Qty cell draws from. The template is never written.
let qtyOverrides = {};
const OVERRIDE_SESSION_KEY = 'bom_price_overrides';
// MIRROR-TO-MES: needs-review — edit-mode block (this comment + editCalculation/
// rebuildOverridesFromSaved/showEditBanner/cancelEdit/editSaveAction + the
// approveCosting & _doApprove edit branches). Port with calculator.html banner+modal.
// ── Edit mode: set when /calculator?edit=<id> loads a PENDING costing for
// re-editing. While these are set, the Save button asks the user to overwrite
// the original record or save a new revision instead of creating a fresh quote.
let editingRecordId    = null;
let editingVersion     = 1;
let editingQuoteNumber = null;
// RT10 — the edited record's chain, from GET /api/calculations/{id}: is_latest, latest_rev, latest_id, next_rev
let editingChain       = {};

// RT10 — Michael's rule (22 Oct): REV = the stored version − 1; the first save is REV 0. The one client mapping
// on this page (services/revisions.py is the server's; frontend/src/lib/revisions.ts the SPA's).
function revLabel(version) {
  const v = parseInt(version, 10);
  return 'REV ' + Math.max((isNaN(v) ? 1 : v) - 1, 0);
}
function _chainOf(p) {
  return { is_latest: !(p && p.is_latest === false), latest_rev: p ? p.latest_rev : null,
           latest_id: p ? p.latest_id : null, next_rev: p ? p.next_rev : null };
}
// While editing, pins the quote's body-variable values (insulation EPS/PU
// thicknesses, by material name) so the recompute reproduces the saved figures
// even if the Body Template's defaults changed since the quote saved.
let editBodyVarOverrides = null;
// RT2 Part 1 — a quote NEVER writes the Body Template. Every thickness a quote
// changes (the rear-door carry, the EPS/PU copy-on-switch, the load and render
// heals, a typed or pasted thickness) lands in THIS costing's own overlay: the
// in-memory BOM row plus quoteVarOverlay (bom id → metres). The overlay rides
// every calc and save as name-keyed body_variable_overrides, so the price
// follows the quote's own door and insulation; the save stores it in the
// costing's body_variables, which a re-open replays through the edit pins; and
// a reload of the SAME quote's BOM (preserveInputs) re-applies it. A fresh body
// type starts a fresh overlay from the template. Template defaults change only
// in Body Templates, by an administrator — the server refuses a
// variable_value-only PUT /api/bom from anyone else.
let quoteVarOverlay = {};
let quoteVarTrailer = null;   // the trailer id (string) the overlay belongs to

function _resetQuoteVars(tid) {
  quoteVarOverlay = {};
  quoteVarTrailer = (tid != null && tid !== '') ? String(tid) : null;
}

// Set one thickness on THIS quote (never the template). Returns true when the
// value changed.
function _setQuoteVar(row, v) {
  if (!row) return false;
  const val = Number(v) || 0;
  const changed = row.variable_value == null || (Number(row.variable_value) || 0) !== val;
  row.variable_value = val;
  quoteVarOverlay[String(row.id)] = val;
  if (quoteVarTrailer == null) quoteVarTrailer = String(document.getElementById('trailer-select')?.value || '');
  return changed;
}

// After the same quote reloads its BOM, put its own thicknesses back on the
// freshly-fetched template rows.
function _reapplyQuoteVars() {
  for (const r of (bomData || [])) {
    const k = String(r.id);
    if (Object.prototype.hasOwnProperty.call(quoteVarOverlay, k)) r.variable_value = quoteVarOverlay[k];
  }
}

// The overlay keyed the way the server overlays body variables: by material name.
function _quoteVarsPayload() {
  const out = {};
  for (const r of (bomData || [])) {
    const k = String(r.id);
    if (r && r.is_body_option && r.material_name != null
        && Object.prototype.hasOwnProperty.call(quoteVarOverlay, k)) {
      out[String(r.material_name)] = Number(quoteVarOverlay[k]) || 0;
    }
  }
  return out;
}
// Edit-replay (legacy records with no UI snapshot): forces the recompute to
// reproduce the saved result exactly — include only the saved-included rows with
// their saved formulas + prices. { userExcluded:[], formulaOverrides:{},
// savedPrices:{}, optionalEnabled:[] }. Null = normal/snapshot editing.
let editReplay = null;
// ── RT8 (v1.62.0) — frozen editing ──────────────────────────────────────────
// frozen: the pending costing open for Edit at its SAVED prices { recordId, saved (the stored result), savedAt,
//   quoteNumber, version, library, repair, snap (its UI snapshot), dims (its saved size) } — null otherwise.
// repricedFrom: after "Update to today's prices" { recordId, quoteNumber, savedAt, newOptions, repricedAt }; the
//   quote now prices at today's template and saves as a new revision only.
// _frozenReadOnly / _frozenReadOnlyMeta: a record whose saved copy cannot be replayed (ratified default 10) opens
//   read-only, with re-pricing as the way to edit it.
// _calcGen: the calculation generation — a result that started before a newer calculation or save is dropped.
// _calcSuspended: while a saved quote is being opened no calculation may start (the queued auto-calc that used to
//   land after the balance check — RT8_RETURN_1 §4 — is impossible by construction).
// _todayOptionState: today's option defaults as loadBOM seeded them, captured before the saved snapshot replaces
//   them; the re-price lays the snapshot OVER them (the overlay rule). _overlayPicks: the user's choices for new
//   option groups that have no template default. _userTouchedBody: the user changed the body while the page was
//   still loading, so the last-session restore stands down (RT7's Q5).
let frozen = null;
let repricedFrom = null;
let _frozenReadOnly = false;
let _frozenReadOnlyMeta = null;
let _calcGen = 0;
let _calcSuspended = false;
let _todayOptionState = null;
let _overlayPicks = {};
let _userTouchedBody = false;
let bodyOptionSelections = {};  // bomId (string) → boolean
let drdSrdEnabled = {};         // groupName → boolean; master ON/OFF toggle for DRD / SRD
// Settings-page draft flag states (v2 trailers only).
// keyed by flagBindingName/label → bool. Populated from localStorage draft
// visual-body-configurator-ui:{tid} when the trailer has a settings draft.
let draftFlagState = {};
let _draftFlagStateTrailer = null;  // which tid draftFlagState is seeded for
// v1.53 — per-flag THICKNESS for name-only (unbound) flags, keyed by the same
// flagBindingName/label as draftFlagState, value in METRES. A masterless draft
// body (Manni RIGIDS CB class: real BOM, zero is_body_option rows) has no
// template row to hold variable_value, so this map is the thickness channel:
// it feeds the calc as name-keyed body_variable_overrides, which the formula
// engine resolves for {FLAG NAME} tokens (case-insensitive). The editable
// suffix renders ONLY for flags some formula on the body actually references
// — the number shown can never be one the calc ignores.
let draftFlagVars = {};
// Selected category-radio per parent folder. Used to track masterless category
// radios (those whose section has no resolvable owner master on this trailer
// — e.g. a section that exists in the global pool but no body-option master
// references it locally). For those, server-side gating is impossible by ID;
// we fall back to excluded_categories (section-name based) and use this map
// to know which sibling is the "selected" one in each radio group.
let draftCategoryRadioState = {};
let draftMasterlessCatState = {}; // sourceCategoryKey → boolean for masterless tickbox categories
let draftFolderState = {};   // nodeId → boolean for radio/tickbox folders
const _DRDSR_TOGGLE_GROUPS = ['DRD', 'SRD'];

function _boSelKey(tid)    { return `body_opt_sel_${tid}`; }
function _drdSrdKey(tid)   { return `drd_srd_${tid}`; }

// ── v1.51 — BOM price tips are OPT-IN (Michael, 25 Aug) ─────────────────────
// The coloured price bubbles (quote-only override / recently updated / outdated
// / bulk-updated) used to fire on every hover anywhere in the BOM. They are now
// off unless the user ticks "Tips" in the Bill of Materials header.
//
// Two mechanisms have to go together. The CSS bubble is gated on
// body[data-tips="on"]; the NATIVE browser tooltip is a `title` attribute
// carrying the SAME text, and CSS cannot suppress that — so the attribute is
// simply not emitted while tips are off. Gating only the CSS would leave the
// browser's own tooltip popping up a second later, which reads as a broken
// toggle. The `data-tooltip` attribute stays either way: it is the bubble's
// text source, it is inert without the hover rule, and journeys read it.
//
// NOT a per-body preference: it is how this user likes to read the table, so it
// is one key, not one per trailer.
const TIPS_KEY = 'bom_price_tips';
let tipsEnabled = false;

function _priceTipAttrs(text) {
  if (!text) return '';
  const esc = escHtml(text);
  return tipsEnabled ? ` data-tooltip="${esc}" title="${esc}"` : ` data-tooltip="${esc}"`;
}

/** Paint the flag the CSS reads. Body-level so it covers both BOM renderers. */
function _applyTipsFlag() {
  if (tipsEnabled) document.body.setAttribute('data-tips', 'on');
  else document.body.removeAttribute('data-tips');
  const box = document.getElementById('bom-tips-toggle');
  if (box) box.checked = tipsEnabled;
}

function loadTipsPref() {
  try { tipsEnabled = localStorage.getItem(TIPS_KEY) === '1'; } catch (_) { tipsEnabled = false; }
  _applyTipsFlag();
  _globalTooltipState = tipsEnabled ? 'on' : 'off';
}

/** Reveal the Tips control once a BOM is on screen (same lifecycle as Sort). */
function _showTipsToggle() {
  const lbl = document.getElementById('bom-tips-lbl');
  if (lbl) lbl.style.display = 'inline-flex';
  const box = document.getElementById('bom-tips-toggle');
  if (box) box.checked = tipsEnabled;
}

/** Add/remove the native `title` on price cells already in the DOM.
 *
 *  Patched IN PLACE rather than re-rendered. Re-rendering here is actively
 *  wrong: refreshBomDisplay() paints the PRE-calc parts view, so calling it
 *  after a calculation replaces the costed table with the uncosted one - the
 *  toggle would wipe the user's results (209 price cells -> 0, measured).
 *  In-place is also instant and cannot disturb collapse state or scroll.
 *
 *  `data-tooltip` is only ever emitted on price cells - calculator.js has
 *  exactly two such render sites - so it is the precise handle for "the cells
 *  whose tip this toggle owns". */
function _syncPriceTitles() {
  document.querySelectorAll('#bom-area [data-tooltip]').forEach(el => {
    if (tipsEnabled) el.setAttribute('title', el.getAttribute('data-tooltip'));
    else el.removeAttribute('title');
  });
}

function onBomTipsToggle(on) {
  tipsEnabled = !!on;
  try { localStorage.setItem(TIPS_KEY, tipsEnabled ? '1' : '0'); } catch (_) {}
  _applyTipsFlag();
  _syncPriceTitles();
  _applyTipsToHoverPanels();
}

/** The hover FORMULA panel (and the skin/taping/floor/cleat panels) share one
 *  page-level state. Tips owns it: off means off, on restores the ordinary
 *  'on' state that the row-click cycle then steps through. */
function _applyTipsToHoverPanels() {
  _globalTooltipState = tipsEnabled ? 'on' : 'off';
  if (!tipsEnabled) {
    if (typeof _hideFormulaTooltip === 'function') _hideFormulaTooltip();
    if (typeof _hidePricingTooltips === 'function') _hidePricingTooltips();
  }
}

// ── v1.51 — PU insulation foam grade (32D PU FOAM / 4G FOAM) ────────────────
// ONE selection per costing, not per category: every PU foam line in the BOM
// follows it. Price-only — thickness, weight and every derived value are
// untouched. Stored BOM prices are the 32D side, so 4G is derived server-side
// by the price-list ratio; the client only ever sends WHICH grade is chosen.
const INS_FOAM_32D = '32D';
const INS_FOAM_4G  = '4G';
const INS_FOAM_LABELS = { [INS_FOAM_32D]: '32D PU FOAM', [INS_FOAM_4G]: '4G FOAM' };
let insulationFoam = INS_FOAM_32D;

function normaliseInsFoam(v) {
  const t = String(v || '').trim().toUpperCase();
  return (t === INS_FOAM_4G || t === '4G FOAM') ? INS_FOAM_4G : INS_FOAM_32D;
}

// RT2 Part 1c (RT2_RULING_1 R6) — the grade a NEW costing on this body opens
// on: the body's own default, set by an admin in Body Templates ('32D' unless
// set to '4G'). It replaces the v1.51 per-browser memory (ins_foam_<tid> in
// localStorage), which let one browser's last choice decide where a quote
// started — the same class of defect as Part 1. A saved costing keeps its own
// grade (applyCalculationInputs); the user can still change it on the quote.
function _bodyDefaultFoam(tid) {
  const t = (typeof trailerDefaults !== 'undefined') ? trailerDefaults[+tid] : null;
  return normaliseInsFoam(t && t.default_insulation_foam);
}

/** True when this body has at least one PU foam COST line — the toggles
 *  ("FRONT PU", "SIDES PU", …) are body options, not foam. Mirrors
 *  services/insulation_foam.is_pu_foam_row so panel and price agree. */
function _bodyUsesPuFoam(items) {
  return (items || []).some(it => !it.is_body_option
    && ['PU', 'PU FOAM'].includes(String(it.material_name || '').trim().toUpperCase()));
}

/** True when a PU side of an insulation pair is currently selected — i.e. the
 *  grade is actually pricing something right now. An all-EPS configuration
 *  still shows the control, it just has nothing to move. */
function _puInsulationSelected(items) {
  return (items || []).some(it => it.is_body_option
    && String(it.body_option_subgroup || '').toUpperCase() === 'INSULATION'
    && String(it.material_name || '').trim().toUpperCase().endsWith(' PU')
    && bodyOptionSelections[String(it.id)]);
}

function onInsFoamChange(grade) {
  if (frozen || _frozenReadOnly) {   // RT8 — the foam grade is as saved
    renderInsulationFoam(bomData);
    toast(FROZEN_LOCK_TEXT, 'warn');
    return;
  }
  const next = normaliseInsFoam(grade);
  if (next === insulationFoam) return;
  insulationFoam = next;
  renderInsulationFoam(bomData);
  refreshBomDisplay();
  scheduleCalc();
}

/** RT5 (RT5_RULING_1) — True when the options panel, as drawn right now, OFFERS a PU insulation choice: a control
 *  bound to one of the body's PU insulation masters in any of the three renderers (flat radio / tick, Settings
 *  draft flag, configurator tree row), or a draft flag named after one. Read from the panel itself, so it follows
 *  the draft (a chiller whose draft offers no PU) and not the body's family. */
function _puInsulationOffered(items) {
  // RT6 (RT6_DISPATCH default 4) — a choice the family's rule forbids is greyed out, and counts as NOT offered
  const pu = (items || []).filter(it => it.is_body_option && !it.rule_forbidden
    && String(it.body_option_subgroup || '').toUpperCase() === 'INSULATION'
    && String(it.material_name || '').trim().toUpperCase().endsWith(' PU'));
  if (!pu.length) return false;
  const list = document.getElementById('body-options-list');
  if (!list) return false;
  if (pu.some(it => _xpRowRendered(it.id)
      || list.querySelector(`.bot-opt-row[data-mid="${String(it.id)}"]`))) return true;
  const names = new Set(pu.map(it => String(it.material_name).trim().toUpperCase()));
  return [...list.querySelectorAll('[data-draft-flag]')]
    .some(el => names.has(String(el.dataset.draftFlag || '').trim().toUpperCase()));
}

function renderInsulationFoam(items) {
  const host = document.getElementById('insulation-foam-block');
  if (!host) return;
  if (!_bodyUsesPuFoam(items)) { host.style.display = 'none'; host.innerHTML = ''; return; }
  // RT5 (RT5_RULING_1) — no PU choice on the panel and none selected: the grade cannot apply here, so the picker
  // is hidden (it contradicted "No PU insulation for Chillers"). DISPLAY ONLY: insulationFoam is untouched and
  // every payload still carries it exactly as before. A PU choice offered, or one selected (an older costing
  // re-opened with PU on it), shows the picker as today.
  if (!_puInsulationOffered(items) && !_puInsulationSelected(items)) {
    host.style.display = 'none'; host.innerHTML = ''; return;
  }
  host.style.display = '';
  const live = _puInsulationSelected(items);
  // RT2 R6.3 — say where the opening grade came from: the body's default
  // carries "(body default)", so sales can see why a quote opened on 4G.
  const bodyDefault = _bodyDefaultFoam(document.getElementById('trailer-select')?.value);
  const radio = (grade) => `
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;user-select:none;font-size:11px">
        <input type="radio" name="ins-foam" value="${grade}"
               ${insulationFoam === grade ? 'checked' : ''}
               ${grade === bodyDefault ? 'data-body-default="1"' : ''}
               style="accent-color:var(--blue);width:13px;height:13px;cursor:pointer"
               onchange="onInsFoamChange(this.value)"/>
        <span>${INS_FOAM_LABELS[grade]}${grade === bodyDefault
          ? ' <span class="ins-foam-default" style="color:var(--text-dim)">(body default)</span>' : ''}</span>
      </label>`;
  host.innerHTML = `
    <div style="font-size:10px;letter-spacing:.5px;text-transform:uppercase;color:var(--text-dim);margin-bottom:5px">
      Insulation foam
    </div>
    <div style="display:flex;gap:16px;flex-wrap:wrap">
      ${radio(INS_FOAM_32D)}${radio(INS_FOAM_4G)}
    </div>
    ${live ? '' : `<div style="margin-top:5px;font-size:9px;color:var(--text-dim)">
      No PU insulation selected — the grade prices nothing on this configuration.</div>`}`;
}

function saveBodyOptSel() {
  const tid = document.getElementById('trailer-select')?.value;
  if (!tid || !Object.keys(bodyOptionSelections).length) return;
  try { localStorage.setItem(_boSelKey(tid), JSON.stringify(bodyOptionSelections)); } catch(_) {}
}

function loadBodyOptSel(tid) {
  try {
    const raw = localStorage.getItem(_boSelKey(tid));
    if (!raw) return;
    const saved = JSON.parse(raw);
    // Pre-populate bodyOptionSelections; renderBodyOptions will only seed items not already present
    Object.assign(bodyOptionSelections, saved);
  } catch(_) {}
}

function saveDrdSrdEnabled() {
  const tid = document.getElementById('trailer-select')?.value;
  if (!tid) return;
  try { localStorage.setItem(_drdSrdKey(tid), JSON.stringify(drdSrdEnabled)); } catch(_) {}
}

function loadDrdSrdEnabled(tid) {
  try {
    const raw = localStorage.getItem(_drdSrdKey(tid));
    if (raw) Object.assign(drdSrdEnabled, JSON.parse(raw));
  } catch(_) {}
}

// ── Last-session persistence ───────────────────────────────────────────────────
// Saves the full costing state so that returning to /calculator restores where
// the user left off, regardless of which page they visited in between.

const LAST_SESSION_KEY = 'last_costing_session';

function saveLastSession() {
  const tid = document.getElementById('trailer-select')?.value;
  if (!tid) return;

  const _v = id => document.getElementById(id)?.value ?? '';
  const chOn = document.getElementById('f-chassis-on')?.checked || false;

  try {
    localStorage.setItem(LAST_SESSION_KEY, JSON.stringify({
      trailer_type_id: tid,
      dims: {
        length:               +_v('f-length')      || 0,
        width:                +_v('f-width')       || 0,
        height:               +_v('f-height')      || 0,
        floor_thickness:      +_v('f-floor-thick') || 0,
        panel_thickness:      +_v('f-panel-thick') || 0,
        insulation_thickness: +_v('f-insul-thick') || 0,
        num_axles:            +_v('f-axles')       || 0,
        num_doors:            +_v('f-doors')       || 0,
      },
      margin:      +_v('f-margin') || 0,
      ratio:       _v('f-ratio'),
      customer_id: _v('cust-select') || null,
      contact_id:  _v('contact-select') || null,
      end_user_id: _v('end-user-select') || null,
      chassis_on:  chOn,
      chassis: chOn ? {
        length:        +_v('f-ch-length')     || 0,
        axle_count:    +_v('f-ch-axles')      || 0,
        lift_count:    +_v('f-ch-lift-count') || 0,
        tyre_style:    _v('f-ch-tyre-style')  || 'dual',
        suspension_id: +_v('f-ch-suspension') || null,
        lift_type_id:  +_v('f-ch-lift-type')  || null,
        brake_id:      +_v('f-ch-brake')      || null,
        tyre_id:       +_v('f-ch-tyre')       || null,
        rim_id:        +_v('f-ch-rim')        || null,
      } : null,
      body_options: { ...bodyOptionSelections },
      drd_srd:     { ...drdSrdEnabled },
      // RT2 — this costing's own foam grade and thicknesses (the template is never
      // written, so they live only here until the costing is saved).
      insulation_foam: insulationFoam,
      quote_vars: (quoteVarTrailer === String(tid)) ? { ...quoteVarOverlay } : {},
      discount_kind:  discountKind,
      discount_input: discountInput,
    }));
  } catch(_) {}
}

async function restoreLastSession() {
  // RT8 (RT7's Q5) — the page's five awaited loads run before this; a user who picked a body in the meantime has
  // started a costing, and the restore stands down rather than overwrite it (the re-render that replaced an open
  // menu was RT7's flaky repair journey).
  if (_userTouchedBody) return false;
  let session;
  try {
    const raw = localStorage.getItem(LAST_SESSION_KEY);
    if (!raw) return false;
    session = JSON.parse(raw);
  } catch(_) { return false; }

  if (!session?.trailer_type_id) return false;

  const sel = document.getElementById('trailer-select');
  if (!sel.querySelector(`option[value="${session.trailer_type_id}"]`)) return false;

  // Pre-populate selections before loadBOM so preserveInputs:true keeps them.
  // v2 trailers always start from configurator defaults — skip restoring stale
  // session body-option selections that may reference masters now hidden from
  // the panel (e.g. legacy "BODY OPTIONS" / DRD / SRD groups). Without this,
  // a stale `bodyOptionSelections["<legacy_master_id>"] = true` would keep
  // bom_conditions firing and items appearing that the configurator excludes.
  const _isV2 = !!(trailerDefaults[session.trailer_type_id] && trailerDefaults[session.trailer_type_id].configurator_v2);
  if (!_isV2) {
    if (session.body_options) Object.assign(bodyOptionSelections, session.body_options);
    if (session.drd_srd)      Object.assign(drdSrdEnabled,        session.drd_srd);
  }
  // RT2 — the foam grade and the thicknesses follow the same rule as the
  // selections they belong to: a v1 body resumes its own; a v2 body restarts
  // from its defaults (the body's default foam, the template's thicknesses).
  insulationFoam = (!_isV2 && session.insulation_foam)
    ? normaliseInsFoam(session.insulation_foam) : _bodyDefaultFoam(session.trailer_type_id);
  _resetQuoteVars(session.trailer_type_id);
  if (!_isV2 && session.quote_vars && typeof session.quote_vars === 'object') {
    quoteVarOverlay = { ...session.quote_vars };
  }

  sel.value = session.trailer_type_id;
  await loadBOM({ preserveInputs: true });
  if (_userTouchedBody) return false;   // RT8 — the user changed the body during the load: theirs wins

  // Restore dimension + config fields
  const _set = (id, val) => {
    const el = document.getElementById(id);
    if (el && val != null && val !== 0) el.value = val;
  };
  const d = session.dims || {};
  _set('f-length',      d.length);
  _set('f-width',       d.width);
  _set('f-height',      d.height);
  _set('f-floor-thick', d.floor_thickness);
  _set('f-panel-thick', d.panel_thickness);
  _set('f-insul-thick', d.insulation_thickness);
  _set('f-axles',       d.num_axles);
  _set('f-doors',       d.num_doors);
  _set('f-margin',      session.margin);

  // Restore ratio (loadBOM already populated the options)
  if (session.ratio) {
    const ratioSel = document.getElementById('f-ratio');
    if (ratioSel?.querySelector(`option[value="${session.ratio}"]`))
      ratioSel.value = session.ratio;
  }

  // Restore discount (renderSummary reads these globals on the runCalc below)
  discountKind  = (session.discount_kind === 'percent' || session.discount_kind === 'amount')
                  ? session.discount_kind : null;
  discountInput = discountKind ? (+session.discount_input || 0) : 0;

  // Restore customer (+ the attention-of contact riding the same snapshot)
  if (session.customer_id) setCustomer(session.customer_id, session.contact_id || null,
                                       session.end_user_id || null);

  // Restore chassis if it was enabled
  if (session.chassis_on && session.chassis) {
    const chOn = document.getElementById('f-chassis-on');
    const wrap  = document.getElementById('chassis-fields');
    if (chOn) chOn.checked = true;
    if (wrap) wrap.style.display = '';
    await _loadChassisOptions();
    const ch = session.chassis;
    _set('f-ch-length',     ch.length);
    _set('f-ch-axles',      ch.axle_count);
    _set('f-ch-tyre-style', ch.tyre_style);
    _refreshChassisDropdowns();
    _set('f-ch-suspension', ch.suspension_id);
    _set('f-ch-brake',      ch.brake_id);
    _set('f-ch-tyre',       ch.tyre_id);
    _set('f-ch-rim',        ch.rim_id);
    _set('f-ch-lift-type',  ch.lift_type_id);
    _set('f-ch-lift-count', ch.lift_count);
    _updateChassisCounts();
    if (ch.length) {
      const chLenEl = document.getElementById('f-ch-length');
      if (chLenEl) chLenEl.dataset.userTouched = '1';
    }
  }

  await runCalc();
  return true;
}

// Master ON/OFF toggle for a DRD/SRD group — mutually exclusive with each other
async function onDrdSrdToggle(grp, checked) {
  // Door active before this change (for carrying the rear-door thickness across).
  const prevGrp = _DRDSR_TOGGLE_GROUPS.find(g => drdSrdEnabled[g]);
  if (checked) {
    _DRDSR_TOGGLE_GROUPS.forEach(g => {
      drdSrdEnabled[g] = (g === grp);
      if (g !== grp) _clearDrdSrdSelections(g);  // deactivate the other group
    });
    // Carry the rear-door insulation thickness onto the newly-selected door,
    // zero the other. Default 0.06 m when nothing is set yet.
    await _carryRearDoorThickness(grp, (prevGrp && prevGrp !== grp) ? prevGrp : null);
  } else {
    drdSrdEnabled[grp] = false;
    _clearDrdSrdSelections(grp);
    // No rear door selected → zero this door's insulation so it neither warns
    // nor leaks a deduction into the {SRD …} formulas. This quote only (RT2).
    const pair = _doorInsulationPair(grp);
    if (pair) {
      for (const row of [pair.eps, pair.pu]) {
        if ((Number(row.variable_value) || 0) !== 0) _setQuoteVar(row, 0);
      }
    }
  }
  saveDrdSrdEnabled();
  renderBodyOptions(bomData);
  refreshBomDisplay();
  scheduleCalc();
}

// Seed drdSrdEnabled from body_option_default only when no localStorage state was found.
// Called once after BOM loads; groups already in drdSrdEnabled (from localStorage) are skipped.
function _seedDrdSrdFromDefaults(items) {
  _DRDSR_TOGGLE_GROUPS.forEach(grp => {
    if (grp in drdSrdEnabled) return;  // localStorage value takes precedence
    drdSrdEnabled[grp] = items.some(
      it => it.is_body_option && it.body_option_group === grp && it.body_option_default
    );
  });
  // Enforce mutual exclusion: if both defaulted to ON, keep only the first
  const bothOn = _DRDSR_TOGGLE_GROUPS.filter(g => drdSrdEnabled[g]);
  if (bothOn.length > 1) {
    bothOn.slice(1).forEach(g => { drdSrdEnabled[g] = false; });
  }
}

function _clearDrdSrdSelections(grp) {
  bomData.forEach(it => {
    if (it.is_body_option && it.body_option_group === grp)
      bodyOptionSelections[String(it.id)] = false;
  });
}

// ── Body-option sub-group helpers ─────────────────────────────────────────────
// A "sub-group" is the body_option_subgroup field on each BOM item.
// Items sharing the same group+subgroup are treated as a radio set (pick one).
// Items with no subgroup, or alone in their subgroup, are independent toggles.

function _boSubgroupKey(it) {
  return it.body_option_group + '|' + (it.body_option_subgroup || '');
}

// --- Insulation EPS/PU pairing -------------------------------------------
// Each insulation location (DRD, FRONT, …) is an EPS/PU pair: two body-option
// masters sharing body_option_group + body_option_subgroup, one named …EPS,
// the other …PU. Each carries a thickness in variable_value.

// Given a body-option master id, return { eps, pu } when its subgroup contains
// exactly one EPS row and one PU row, else null. Identity is structural
// (group+subgroup + name), so no hardcoded location names.
function _insulationPairFor(masterId) {
  const row = bomData.find(r => String(r.id) === String(masterId));
  if (!row || !row.is_body_option) return null;
  const key = _boSubgroupKey(row);
  const sibs = bomData.filter(r => r.is_body_option && _boSubgroupKey(r) === key);
  if (sibs.length !== 2) return null;
  const eps = sibs.find(r => (r.material_name || '').toUpperCase().includes('EPS'));
  const pu  = sibs.find(r => (r.material_name || '').toUpperCase().includes('PU'));
  if (!eps || !pu || eps.id === pu.id) return null;
  return { eps, pu };
}

// v1.42.1 — keep the edit pin honest on a deliberate in-edit toggle. The pin
// (editBodyVarOverrides) exists so REOPENING a saved quote reproduces its figures
// even after global copy-on-switches moved the body template; but it rides every
// recompute payload (body_variable_overrides), so a pair the user toggles INSIDE
// the edit never reached the numbers — the radios (and the template, which the
// switch still writes) said EPS while the quantities stayed pinned to the saved
// state (the N9936 frozen-quantity report). Mirroring just the switched rows into
// the pin lets the deliberate change through while every untouched variable keeps
// its saved-figure stability.
function _pinBodyVar(row, v) {
  if (!editBodyVarOverrides || !row || row.material_name == null) return;
  editBodyVarOverrides[String(row.material_name)] = Number(v) || 0;
}

// ── Rear-door (DRD/SRD) insulation carry ─────────────────────────────────
// A body is quoted as EITHER double rear doors (DRD) OR a single rear door
// (SRD), never both. There is one rear-door insulation thickness that follows
// the user's door-type choice: only the selected door carries it; the other
// door is zeroed. All BOM skin formulas read {SRD EPS}/{SRD PU} (none read
// {DRD …}), so a DRD quote (SRD = 0) deducts no rear-door insulation while an
// SRD quote does — this is the intended costing.
const DEFAULT_REAR_DOOR_THICKNESS_M = 0.06;

// The EPS/PU insulation pair under a DRD/SRD door group, or null.
// v1.44.2 — a row is an insulation-pair member when its group+subgroup set is
// a structural EPS/PU pair (_insulationPairFor's identity rule). Used to render
// the thickness span even when variable_value is NULL: a pair row with no
// value must show a loud, editable (0.000 m) — NULL used to hide the span, the
// red both-zero warning AND the click-to-edit target (Michael 4 Aug).
function _isInsulationPairMember(row) {
  return !!(row && row.is_body_option && _insulationPairFor(row.id));
}

// NOTE (v1.44.2 discovery): panel-pair alignment on load needs NO new
// machinery — _enforceInsulationInvariant() (v1.39.10) already carries a
// stranded sibling value onto the selected side at the renderBodyOptions
// chokepoint, for every pair, on every render, in both renderers. Only two
// gaps existed: the NON-quoted rear door (v1.44.1's load guard) and
// never-seeded NULL pairs, which the invariant deliberately skips — those are
// made loud + editable by _isInsulationPairMember-driven rendering instead.

function _doorInsulationPair(grp) {
  const sibs = bomData.filter(r => r.is_body_option
    && r.body_option_group === grp
    && (r.body_option_subgroup || '').toUpperCase() === 'INSULATION'
    && /EPS|PU/i.test(r.material_name || ''));
  const eps = sibs.find(r => /EPS/i.test(r.material_name || ''));
  const pu  = sibs.find(r => /PU/i.test(r.material_name || '') && !/EPS/i.test(r.material_name || ''));
  return (eps && pu) ? { eps, pu } : null;
}

// The active thickness + side carried by a pair, or null when both are zero.
function _doorActiveCell(pair) {
  if (!pair) return null;
  const e = Number(pair.eps.variable_value) || 0;
  const u = Number(pair.pu.variable_value)  || 0;
  if (e > 0) return { T: e, side: 'EPS' };
  if (u > 0) return { T: u, side: 'PU' };
  return null;
}

// Carry the rear-door thickness onto the newly-selected door's matching side
// and zero the other door entirely. Thickness + side follow the previous door
// (so EPS stays EPS, PU stays PU across the switch); default 0.06 m when no
// value exists yet. RT2: on THIS quote only (its overlay) — never the template.
async function _carryRearDoorThickness(newGrp, oldGrp) {
  const newPair = _doorInsulationPair(newGrp);
  if (!newPair) return;                       // door has no insulation pair
  const oldPair = oldGrp ? _doorInsulationPair(oldGrp) : null;
  const active = _doorActiveCell(oldPair) || _doorActiveCell(newPair)
              || { T: DEFAULT_REAR_DOOR_THICKNESS_M, side: 'EPS' };
  const { T, side } = active;
  const writes = [];
  const setVal = (row, v) => {
    v = Number(v) || 0;
    if (_setQuoteVar(row, v)) writes.push([row.id, v]);
    _pinBodyVar(row, v);   // pin mirrors the FINAL pair state even when nothing changed (v1.42.1)
  };
  setVal(newPair.eps, side === 'EPS' ? T : 0);
  setVal(newPair.pu,  side === 'PU'  ? T : 0);
  bodyOptionSelections[String(newPair.eps.id)] = (side === 'EPS');
  bodyOptionSelections[String(newPair.pu.id)]  = (side === 'PU');
  if (oldPair) {
    setVal(oldPair.eps, 0);
    setVal(oldPair.pu,  0);
    bodyOptionSelections[String(oldPair.eps.id)] = false;
    bodyOptionSelections[String(oldPair.pu.id)]  = false;
  }
  if (writes.length) {
    try { toast(`Rear-door insulation → ${side} ${T.toFixed(3)} m on ${newGrp}`, 'success'); } catch (e) {}
  }
}

// v1.44.1 — rear-door invariant on LOAD (Michael 4 Aug): only the selected
// door (DRD/SRD) may carry insulation thickness; the inactive door's EPS/PU
// must be 0 or they keep leaking into the {SRD …}/{DRD …} formula deductions
// (under-quoting the active door's panels). The toggle path already enforces
// this on every switch — this aligns a body whose template carries thickness
// on the door this quote does not quote. Ambiguous door state (no selector
// checked, no solely-enabled gate) → no-op, never guess. Deliberately does NOT
// touch editBodyVarOverrides: a reopened quote keeps reproducing its saved
// figures via the pins + drift banner.
// RT2 Part 1: THIS quote only. It used to PUT the zeros into the Body Template
// on mere OPEN — from whichever door the opening browser remembered — which is
// how one user's last door became the next user's template (RT2_RETURN_1 §1.2).
// It now runs silently on every open and never writes.
async function _zeroInactiveRearDoorInsulation() {
  const active = _selectedRearDoor();
  if (!active) return false;
  let healed = false;
  for (const grp of _DRDSR_TOGGLE_GROUPS) {
    if (grp === active) continue;
    const pair = _doorInsulationPair(grp);
    if (!pair) continue;
    for (const row of [pair.eps, pair.pu]) {
      if ((Number(row.variable_value) || 0) === 0) continue;
      _setQuoteVar(row, 0);
      healed = true;
    }
  }
  return healed;
}

// Map a door-type SELECTOR's name/label to its rear-door group. Matches the
// door-type radio ("DRD"/"SRD") or the folder label ("DOUBLE/SINGLE DOORS"),
// but NOT the insulation rows ("DRD EPS", "SRD PU") or door fittings.
function _doorFromSelectorName(name) {
  const n = (name || '').toUpperCase().trim();
  if (n.includes('DOUBLE')) return 'DRD';
  if (n.includes('SINGLE')) return 'SRD';
  if (n === 'DRD') return 'DRD';
  if (n === 'SRD') return 'SRD';
  return null;
}

// Which rear door is currently selected, independent of configurator layout:
// prefer the checked DOOR TYPE selector (category-radio bodies keep both DRD/SRD
// gates enabled), else fall back to a solely-enabled DRD/SRD gate (folder bodies).
function _selectedRearDoor() {
  for (const it of bomData) {
    if (!it.is_body_option) continue;
    const d = _doorFromSelectorName(it.material_name);
    if (d && bodyOptionSelections[String(it.id)]) return d;
  }
  const on = _DRDSR_TOGGLE_GROUPS.filter(g => drdSrdEnabled[g]);
  return on.length === 1 ? on[0] : null;
}

// v1.43 — release a flipped pair's rows from the per-trailer rowExcl store so
// server gating re-derives them on the next calc (see the call site in
// _applyInsulationCopyZero). The store maps to user_excluded_bom_ids (a FORCE
// exclusion); non-optional rows in it are never legitimate user unticks, so
// dropping them only un-pins — the server's condition/link gating still decides
// actual inclusion. Deliberately does NOT touch editReplay.userExcluded: replay
// mode (legacy snapshot-less records, dev-only — prod has always saved
// snapshots) computes with include_all_items, where gating is bypassed and a
// release would over-include the pair's OTHER side; those records keep the
// frozen-replay semantics they have had since v1.39.9.
function _releaseFlippedPairRows(pair) {
  const grp = (pair.eps.body_option_group || '').trim().toUpperCase();
  const names = [pair.eps.material_name, pair.pu.material_name]
    .filter(Boolean).map(n => n.trim().toUpperCase());
  const tied = new Set();
  (bomData || []).forEach(r => {
    if (!r || r.is_body_option) return;
    const sec = (r.bom_section || '').trim().toUpperCase();
    if (sec.startsWith('OPTIONAL')) return;   // opt-in sections keep their user unticks
    const linked = (r.body_option_linked || '').trim().toUpperCase();
    if ((grp && sec === grp) || (linked && names.includes(linked))) tied.add(+r.id);
  });
  if (!tied.size) return;
  const tidVal = document.getElementById('trailer-select')?.value;
  if (window.OptionalSections && tidVal) {
    const excl = window.OptionalSections.loadRowExcl(+tidVal, 'c1');
    let changed = false;
    [...excl].forEach(id => { if (tied.has(+id)) { excl.delete(id); changed = true; } });
    if (changed) window.OptionalSections.saveRowExcl(+tidVal, 'c1', excl);
  }
}

// Copy-on-switch: when an insulation radio is newly selected, carry the
// sibling's thickness onto the selected row and zero the sibling — on THIS
// quote only (RT2: its overlay, never the Body Template).
async function _applyInsulationCopyZero(selectedMasterId) {
  const pair = _insulationPairFor(selectedMasterId);
  if (!pair) return;
  // v1.43 — a deliberate in-edit flip hands the pair's rows back to the server's
  // own gating. Two force-exclusion stores can otherwise pin the newly-selected
  // side's material lines as "Excluded by user" (N9950-class report, 20 Jul):
  // the edit-replay freeze on snapshot-less records, and the per-trailer rowExcl
  // store. Release every BOM row in the pair's section or linked to either
  // master — conditions/gating re-derive their inclusion on the next calc.
  _releaseFlippedPairRows(pair);
  // Only thickness-bearing pairs participate.
  if (pair.eps.variable_value == null && pair.pu.variable_value == null) return;
  const selected = String(pair.eps.id) === String(selectedMasterId) ? pair.eps : pair.pu;
  const other    = selected === pair.eps ? pair.pu : pair.eps;
  let carry = Number(other.variable_value) || 0;
  if (carry <= 0) {
    // Nothing to carry. For the QUOTED rear door a both-zero pair is an
    // invalid manufacturing state (a rear door is never built uninsulated),
    // so fall back to the default thickness instead of leaving the pair 0/0.
    const grp = pair.eps.body_option_group;
    if (_DRDSR_TOGGLE_GROUPS.includes(grp) && _selectedRearDoor() === grp
        && (Number(selected.variable_value) || 0) <= 0) {
      carry = DEFAULT_REAR_DOOR_THICKNESS_M;
    } else {
      return; // nothing to carry over — both-zero guard will flag it
    }
  }
  _setQuoteVar(selected, carry);
  _setQuoteVar(other, 0);
  _pinBodyVar(selected, carry);   // in-edit toggle must reach the recompute (v1.42.1)
  _pinBodyVar(other, 0);
  toast(`{${selected.material_name}} → ${carry.toFixed(3)} m`, 'success');
}

// Both-zero guard: turn both bv-edit value spans red and show an inline
// warning when an insulation pair has zero thickness on both sides. DOM-scan
// based, so it is idempotent and re-applies correctly after any re-render.
function validateInsulationPairs() {
  const list = document.getElementById('body-options-list');
  if (!list) return;
  // Clear prior state.
  list.querySelectorAll('.ins-warn').forEach(w => w.remove());
  list.querySelectorAll('span.bv-edit.ins-zero-bad').forEach(s => {
    s.classList.remove('ins-zero-bad');
    s.style.color = '#58a6ff';
    s.style.borderBottom = '1px dotted #388bfd';
  });
  // Group rendered bv-edit spans by their row's insulation subgroup.
  const groups = {};
  list.querySelectorAll('span.bv-edit[data-bom-id]').forEach(span => {
    const row = bomData.find(r => String(r.id) === String(span.dataset.bomId));
    if (!row || !row.is_body_option) return;
    const key = _boSubgroupKey(row);
    (groups[key] = groups[key] || []).push(span);
  });
  Object.values(groups).forEach(spans => {
    if (spans.length !== 2) return;
    const pair = _insulationPairFor(spans[0].dataset.bomId);
    if (!pair) return;
    // Suppress the both-zero warning for a DRD/SRD door type that isn't
    // selected — the non-quoted rear door is legitimately 0/0 (only the chosen
    // door carries thickness). This includes the no-door-selected case (both
    // toggled off): with no rear door quoted, neither pair warns. The selected
    // door is auto-populated by _enforceRearDoorInvariant, so for door pairs
    // this warning is only a transient tripwire (a manual edit to 0.000 shows
    // it until the next render, which heals the pair back to the default).
    const _doorGrp = pair.eps.body_option_group;
    if (_DRDSR_TOGGLE_GROUPS.includes(_doorGrp)) {
      const _selDoor = _selectedRearDoor();
      if (_doorGrp !== _selDoor) return;
    }
    const bothZero = (Number(pair.eps.variable_value) || 0) <= 0
                  && (Number(pair.pu.variable_value)  || 0) <= 0;
    if (!bothZero) return;
    spans.forEach(s => {
      s.classList.add('ins-zero-bad');
      s.style.color = '#ff6b6b';
      s.style.borderBottom = '1px dotted #ff6b6b';
    });
    const lastSpan = spans[spans.length - 1];
    const label = lastSpan.closest('label');
    const anchor = label || lastSpan;
    const warn = document.createElement('div');
    warn.className = 'ins-warn';
    warn.innerHTML = `<span style="font-size:11px">⚠</span>&nbsp;<span>Both ${escHtml(pair.eps.material_name)} and ${escHtml(pair.pu.material_name)} can't be zero</span>`;
    warn.style.cssText = 'margin:1px 0 6px 24px;font-size:9px;font-weight:700;color:#ff6b6b;letter-spacing:.5px;background:#2a0d0d;border:1px solid #b03030;border-radius:3px;padding:2px 6px;white-space:nowrap;display:inline-flex;align-items:center;gap:2px';
    anchor.insertAdjacentElement('afterend', warn);
  });
}

// Called when a radio-style sub-group item is clicked
async function onBodyOptRadioChange(bid, groupKey) {
  // Deselect all siblings in the same sub-group, select the clicked one
  bomData.forEach(it => {
    if (it.is_body_option && _boSubgroupKey(it) === groupKey) {
      bodyOptionSelections[String(it.id)] = false;
    }
  });
  bodyOptionSelections[bid] = true;

  const changedItem = bomData.find(it => String(it.id) === bid);

  // If this is an EPS/PU insulation switch, carry the thickness onto the
  // selected side then offer to apply the type switch globally.
  if (changedItem && changedItem.body_option_subgroup === 'INSULATION') {
    const nameUp = (changedItem.material_name || '').toUpperCase();
    const isPU  = nameUp.includes('PU');
    const isEPS = nameUp.includes('EPS');
    if (isPU || isEPS) {
      const targetType = isPU ? 'PU' : 'EPS';
      const otherType  = isPU ? 'EPS' : 'PU';
      await _applyInsulationCopyZero(bid);
      _showInsulationSwitchModal(otherType, targetType);
      return;   // modal's Yes/No will complete the save + render
    }
  }

  saveBodyOptSel();
  renderBodyOptions(bomData);
  refreshBomDisplay();
  scheduleCalc();
}

function _showInsulationSwitchModal(fromType, toType) {
  const icon = toType === 'PU' ? '🔵' : '🟡';
  document.getElementById('insulation-switch-title').innerHTML =
    `${icon} Switch Insulation to ${toType}`;
  // RT6 — a panel whose toType side the family's rule forbids is SKIPPED (it keeps what it has), and the user is told
  const skipped = [...new Set((bomData || []).filter(it => it.is_body_option && it.rule_forbidden && it.rule_class
    && it.rule_class.kind === 'master' && it.rule_class.insulation === toType).map(it => it.rule_class.panel))];
  document.getElementById('insulation-switch-body').textContent =
    `Switch ALL insulation categories from ${fromType} to ${toType}?`
    + (skipped.length ? `\n\n${skipped.join(', ')} will be skipped: ${_ruleNoteOfBody() || `${toType} is not allowed there`}.` : '');

  const yesBtn = document.getElementById('insulation-switch-yes');
  // Clone to remove previous listener
  const fresh = yesBtn.cloneNode(true);
  yesBtn.parentNode.replaceChild(fresh, yesBtn);
  fresh.addEventListener('click', async () => {
    closeModal('modal-insulation-switch');
    const selectedToType = []; // master ids now selected (the toType side of each pair)
    bomData.forEach(it => {
      if (!it.is_body_option || it.body_option_subgroup !== 'INSULATION') return;
      const n = (it.material_name || '').toUpperCase();
      if (!n.includes('EPS') && !n.includes('PU')) return;
      if (it.rule_class && skipped.includes(it.rule_class.panel)) return;   // RT6 — leave that panel as it is
      const on = n.includes(toType);
      bodyOptionSelections[String(it.id)] = on;
      if (on) selectedToType.push(it.id);
    });
    saveBodyOptSel();
    if (skipped.length) {
      toast(`Skipped ${skipped.join(', ')}: ${_ruleNoteOfBody() || `${toType} is not allowed there`}`, 'warn');
    }
    // Carry each location's thickness onto its newly-selected side.
    for (const mid of selectedToType) await _applyInsulationCopyZero(mid);
    renderBodyOptions(bomData);
    refreshBomDisplay();
    scheduleCalc();
  });

  // No button / close just saves what was already selected
  const noBtn = document.querySelector('#modal-insulation-switch .btn-outline');
  const freshNo = noBtn.cloneNode(true);
  noBtn.parentNode.replaceChild(freshNo, noBtn);
  freshNo.addEventListener('click', () => {
    closeModal('modal-insulation-switch');
    saveBodyOptSel();
    renderBodyOptions(bomData);
    refreshBomDisplay();
    scheduleCalc();
  });

  openModal('modal-insulation-switch');
}

// Called when a standalone toggle item is clicked
async function editBodyVariable(span) {
  const bomId = span.dataset.bomId;
  const name  = span.dataset.name;
  if (!bomId) return;
  if (frozen || _frozenReadOnly) { toast(FROZEN_LOCK_TEXT, 'warn'); return; }   // RT8 — thicknesses are as saved
  const current = (span.textContent.match(/[-0-9.]+/) || [''])[0];
  // Replace the span with an inline input
  const inp = document.createElement('input');
  inp.type = 'number';
  inp.step = '0.001';
  inp.min  = '0';
  inp.value = current;
  inp.style.cssText = 'width:60px;font-size:10px;padding:1px 4px;background:#0d2140;color:#58a6ff;border:1px solid #388bfd;border-radius:3px;font-family:var(--font-mono)';
  inp.title = name;
  span.replaceWith(inp);
  inp.focus();
  inp.select();

  let restored = false;
  const restore = (newDisplay, newVal) => {
    if (restored) return; restored = true;
    const fresh = document.createElement('span');
    fresh.className = 'bv-edit';
    fresh.dataset.bomId = bomId;
    fresh.dataset.name  = name;
    fresh.style.cssText = 'color:#58a6ff;font-size:10px;cursor:pointer;border-bottom:1px dotted #388bfd';
    fresh.title = `Click to edit — referenced in formulas as {${name}}`;
    fresh.onclick = e => { e.preventDefault(); e.stopPropagation(); editBodyVariable(fresh); };
    fresh.textContent = newDisplay;
    inp.replaceWith(fresh);
    // Update the cached BOM so subsequent renders/calcs use the new value
    if (newVal != null) {
      const r = (typeof bomData !== 'undefined' ? bomData : []).find(b => String(b.id) === String(bomId));
      if (r) r.variable_value = newVal;
    }
  };

  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') inp.blur();
    if (e.key === 'Escape') restore(`(${Number(current).toFixed(3)} m)`, null);
  });
  inp.addEventListener('blur', async () => {
    const v = parseFloat(inp.value);
    if (isNaN(v) || v < 0) { restore(`(${Number(current).toFixed(3)} m)`, null); return; }
    // v1.52.1 — pin FIRST and unconditionally, exactly as _xpSetThickness does.
    // Inside an edit, editBodyVarOverrides rides every recompute payload and the
    // server replays it over the template (_apply_body_variable_overrides), so a
    // hand-typed thickness that never reached the pin left the totals frozen at
    // the saved figures — the change PUT through and runCalc() ran, but the
    // recompute silently used the OLD value (the N9936 mechanism again; v1.42.1
    // fixed the toggle path and the paste path, never this one). Pinning before
    // the unchanged-value early return matters too: when the template already
    // holds v but the pin still holds the saved figure, re-typing v is exactly
    // how a user tries to break the freeze.
    const _row = (typeof bomData !== 'undefined' ? bomData : []).find(b => String(b.id) === String(bomId));
    const _pinKey = (_row && _row.material_name != null) ? String(_row.material_name) : null;
    const _pinBefore = (editBodyVarOverrides && _pinKey) ? editBodyVarOverrides[_pinKey] : undefined;
    if (_row) _pinBodyVar(_row, v);
    const _pinMoved = !!(editBodyVarOverrides && _pinKey)
      && Number(_pinBefore) !== Number(editBodyVarOverrides[_pinKey]);
    if (v === parseFloat(current)) {
      // The quote already holds v — but releasing a stale pin still changes the
      // numbers, so recompute when the pin moved.
      restore(`(${v.toFixed(3)} m)`, v);
      if (_pinMoved && typeof lastResult !== 'undefined' && lastResult
          && typeof runCalc === 'function') runCalc();
      return;
    }
    // RT2 R3 — a typed thickness changes THIS quote only: its overlay (saved in
    // the costing's body_variables, restored on re-open). It never reaches the
    // Body Template; template defaults are set in Body Templates by an admin.
    if (_row) _setQuoteVar(_row, v);
    restore(`(${v.toFixed(3)} m)`, v);
    toast(`{${name}} → ${v.toFixed(3)} m  ·  this quote only`, 'success');
    // Flag an insulation pair that now has zero thickness on both sides.
    validateInsulationPairs();
    // Re-run the calculation if we have results — the new value affects formulas
    if (typeof lastResult !== 'undefined' && lastResult && typeof runCalc === 'function') {
      runCalc();
    }
  });
}

// Admin-only: rename a body-option group on this trailer.
// The pencil ✎ next to a group header in the Body Options panel calls this.
// Opens modal-rename-body-option-group; confirmRenameBodyOptionGroup commits.
let _renameBogState = { oldName: '', displayName: '', trailerId: 0 };

function renameBodyOptionGroup(spanEl) {
  // oldName may be empty when the user is renaming the synthetic 'MISC'
  // placeholder — those rows have body_option_group IS NULL/''. The backend
  // handles the empty case explicitly.
  const oldName     = spanEl?.dataset?.oldName ?? '';
  const displayName = spanEl?.dataset?.displayName || oldName || 'MISC';
  const tt = parseInt(document.getElementById('trailer-select')?.value || '0') || 0;
  if (!tt) { alertModal('Open a trailer first'); return; }
  _renameBogState = { oldName, displayName, trailerId: tt };
  document.getElementById('rename-bog-current').textContent = displayName;
  const input = document.getElementById('rename-bog-input');
  input.value = oldName || '';      // don't prefill the 'MISC' placeholder
  document.getElementById('rename-bog-confirm').disabled = false;
  openModal('modal-rename-body-option-group');
  // Focus + select after the modal becomes visible
  setTimeout(() => { input.focus(); input.select(); }, 50);
}

async function confirmRenameBodyOptionGroup() {
  const { oldName, trailerId } = _renameBogState;
  const newName = (document.getElementById('rename-bog-input').value || '').trim();
  if (!newName) {
    document.getElementById('rename-bog-input').focus();
    return;
  }
  if (oldName && newName.toUpperCase() === oldName.toUpperCase()) {
    closeModal('modal-rename-body-option-group');
    return;
  }
  const btn = document.getElementById('rename-bog-confirm');
  btn.disabled = true;
  try {
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
    const r = await fetch(`/api/trailers/${trailerId}/body-option-groups/rename`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
      body: JSON.stringify({old_name: oldName, new_name: newName}),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || 'Rename failed');
    closeModal('modal-rename-body-option-group');
    // loadBOM() reads from #trailer-select and re-renders Body Options.
    if (typeof loadBOM === 'function') await loadBOM();
    else window.location.reload();
  } catch (e) {
    alertModal('Rename failed: ' + (e.message || e), { title: 'Rename failed', danger: true });
    btn.disabled = false;
  }
}

function onBodyOptToggleChange(input) {
  const bid = input.dataset.bomId;
  bodyOptionSelections[bid] = input.checked;

  const changedItem = bomData.find(it => String(it.id) === bid);
  let needsRerender = false;

  if (changedItem) {
    const nameUp = (changedItem.material_name || '').toUpperCase();

    // Ticking RICE GRAIN FLOOR auto-selects 1ST ROW KICKPLATES
    if (input.checked && nameUp.includes('RICE GRAIN')) {
      const kickplate = bomData.find(it =>
        it.is_body_option &&
        (it.material_name || '').toUpperCase().includes('1ST ROW') &&
        (it.material_name || '').toUpperCase().includes('KICK'));
      if (kickplate && !bodyOptionSelections[String(kickplate.id)]) {
        bodyOptionSelections[String(kickplate.id)] = true;
        needsRerender = true;
      }
    }

    // Unticking RICE GRAIN FLOOR auto-deselects 1ST ROW KICKPLATES
    if (!input.checked && nameUp.includes('RICE GRAIN')) {
      const kickplate = bomData.find(it =>
        it.is_body_option &&
        (it.material_name || '').toUpperCase().includes('1ST ROW') &&
        (it.material_name || '').toUpperCase().includes('KICK'));
      if (kickplate && bodyOptionSelections[String(kickplate.id)]) {
        bodyOptionSelections[String(kickplate.id)] = false;
        needsRerender = true;
      }
    }

    // Unticking 1ST ROW KICKPLATES while RICE GRAIN FLOOR is active → warn
    if (!input.checked && nameUp.includes('1ST ROW') && nameUp.includes('KICK')) {
      const riceGrainOn = bomData.some(it =>
        it.is_body_option &&
        bodyOptionSelections[String(it.id)] &&
        (it.material_name || '').toUpperCase().includes('RICE GRAIN'));
      if (riceGrainOn) {
        openModal('modal-kickplate-warning');
      }
    }
  }

  saveBodyOptSel();
  if (needsRerender) renderBodyOptions(bomData);
  refreshBomDisplay();
  scheduleCalc();
}
const RECENT_DAYS = 7;
const OUTDATED_DAYS = 90;

// Returns the formatted update date string if within RECENT_DAYS, else null.
function recentUpdateLabel(lastUpdatedStr) {
  if (!lastUpdatedStr) return null;
  const d = new Date(lastUpdatedStr);
  if (isNaN(d)) return null;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - RECENT_DAYS);
  if (d < cutoff) return null;
  return 'Price updated ' + d.toLocaleDateString('en-ZA', { day:'numeric', month:'short', year:'numeric' });
}
// Legacy alias kept for any callers
function isPriceRecentlyUpdated(lastUpdatedStr) { return !!recentUpdateLabel(lastUpdatedStr); }

function outdatedUpdateLabel(lastUpdatedStr) {
  if (!lastUpdatedStr) return null;
  const d = new Date(lastUpdatedStr);
  if (isNaN(d)) return null;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - OUTDATED_DAYS);
  if (d >= cutoff) return null;
  return 'Outdated price from ' + d.toLocaleDateString('en-ZA', { day:'numeric', month:'short', year:'numeric' });
}

// v1.52 — "Updated Sep 2026" marker for lines a bulk price import touched.
// Reads bill_of_materials.price_updated_at (migration 0047); self-expires 30
// days after the apply. STATUS, not a tip: always visible like the price
// colours, never gated by the Tips checkbox.
const IMPORT_BADGE_DAYS = 30;
function importUpdatedBadge(stampStr) {
  if (!stampStr) return '';
  const d = new Date(stampStr);
  if (isNaN(d) || (Date.now() - d.getTime()) > IMPORT_BADGE_DAYS * 864e5) return '';
  const lbl = 'Updated ' + d.toLocaleDateString('en-ZA', { month: 'short', year: 'numeric' });
  return ` <span class="price-updated-badge" title="${lbl} — bulk price import">${lbl}</span>`;
}

function saveOverridesToSession() {
  const tid = document.getElementById('trailer-select')?.value;
  if (!tid || (!Object.keys(priceOverrides).length && !Object.keys(qtyOverrides).length)) {
    sessionStorage.removeItem(OVERRIDE_SESSION_KEY);
    return;
  }
  sessionStorage.setItem(OVERRIDE_SESSION_KEY, JSON.stringify({
    trailer_id: String(tid),
    user_id: CURRENT_USER_ID,
    overrides: priceOverrides,
    qty_overrides: qtyOverrides,   // RT13 — the quote's quantities ride the same round trip
  }));
}

function restoreOverridesFromSession(tid) {
  // Only restore on the explicit return-trip from a permanent-price edit.
  // This prevents overrides from leaking into new quotes or to other users.
  const returnFlag = sessionStorage.getItem('_calc_return');
  if (!returnFlag) return 0;
  sessionStorage.removeItem('_calc_return');
  try {
    const raw = sessionStorage.getItem(OVERRIDE_SESSION_KEY);
    if (!raw) return 0;
    const data = JSON.parse(raw);
    if (String(data.trailer_id) !== String(tid)) return 0;
    if (data.user_id !== undefined && data.user_id !== CURRENT_USER_ID) return 0;
    if (data.qty_overrides && typeof data.qty_overrides === 'object') qtyOverrides = data.qty_overrides;   // RT13
    const entries = Object.entries(data.overrides || {});
    if (!entries.length) return 0;
    priceOverrides = data.overrides;
    return entries.length;
  } catch(e) { return 0; }
}

function clearOverrideSession() {
  sessionStorage.removeItem(OVERRIDE_SESSION_KEY);
  priceOverrides = {};
  qtyOverrides = {};   // RT13 — wherever the quote's prices start clean, so do its quantities
}

// ── WO v1.39.9 — preserve the in-progress costing across the permanent-price
// round-trip. ctxEditPermanent navigates the whole page to /admin/materials and
// back; the return URL (?trailer=N) reloaded the calculator from trailer
// DEFAULTS, so everything the user had in flight — dimensions, insulation and
// body-option selections (incl. the v2 configurator draft state), ratio,
// customer, chassis, discount, and an open edit binding — silently reset. Only
// the price overrides survived (the _calc_return machinery above).
// _saveReturnState snapshots the full working state at navigation time;
// _restoreReturnState replays it on the flagged return trip. One-shot and
// scoped (trailer + user), exactly like the override session restore.
const RETURN_STATE_KEY = 'calc_return_state';
// A permanent-edit detour is minutes, not hours: a stale payload (e.g. the user
// abandoned the admin page and opened a NEW costing for the same trailer next
// day, same tab) must NOT resurrect old state or an old edit binding.
const RETURN_STATE_TTL_MS = 30 * 60 * 1000;

// Arm the round-trip at the ACTUAL navigation points (the plain destUrl jump +
// the four warn-modal proceed handlers) — NOT before the modal branch: a modal
// CANCEL must leave nothing armed, or a later same-tab ?trailer= load would
// silently replay a stale snapshot (and clobber the durable selection stores).
function _armReturnTrip() {
  const tid = document.getElementById('trailer-select')?.value;
  saveOverridesToSession();
  sessionStorage.setItem('_calc_return', '1');
  _saveReturnState(tid);
}

function _saveReturnState(tid) {
  saveLastSession();   // dims/margin/ratio/customer/chassis/discount → LAST_SESSION_KEY
  try {
    sessionStorage.setItem(RETURN_STATE_KEY, JSON.stringify({
      trailer_id: String(tid),
      user_id: (typeof CURRENT_USER_ID !== 'undefined') ? CURRENT_USER_ID : undefined,
      ts: Date.now(),
      // v1.52 — who the in-flight costing is being captured for. Rides THIS one-shot,
      // user-scoped detour payload only — never the durable last-session store, where a
      // pick made yesterday would silently credit today's new costing to someone else.
      capture_for_user_id:  (typeof captureForUserId !== 'undefined') ? captureForUserId : null,
      capture_for_username: (typeof _captureForUsername === 'function')
                              ? _captureForUsername(captureForUserId) : null,
      // The body-options panel state. For v2 configurator bodies this lives in
      // the draft stores, which LAST_SESSION does not carry — and whose restore
      // is deliberately skipped for v2 on plain loads (the Excel-audit rule),
      // so it must ride this payload to survive the round-trip.
      body_option_selections: { ...bodyOptionSelections },
      drd_srd:                { ...drdSrdEnabled },
      draft_flag_state:       (typeof draftFlagState          !== 'undefined') ? { ...draftFlagState }          : null,
      draft_category_radio:   (typeof draftCategoryRadioState !== 'undefined') ? { ...draftCategoryRadioState } : null,
      draft_masterless_cat:   (typeof draftMasterlessCatState !== 'undefined') ? { ...draftMasterlessCatState } : null,
      draft_folder:           (typeof draftFolderState        !== 'undefined') ? { ...draftFolderState }        : null,
      optional_sections_enabled: window.OptionalSections ? [...window.OptionalSections.loadEnabled(+tid)]       : [],
      optional_row_excl:         window.OptionalSections ? [...window.OptionalSections.loadRowExcl(+tid, 'c1')] : [],
      // RT2 — the quote's own foam grade and thicknesses (never in the template)
      // must survive the detour too.
      insulation_foam: insulationFoam,
      quote_vars: (quoteVarTrailer === String(tid)) ? { ...quoteVarOverlay } : {},
      editing: (typeof editingRecordId !== 'undefined' && editingRecordId) ? {
        record_id: editingRecordId,
        version:   (typeof editingVersion     !== 'undefined' && editingVersion)     ? editingVersion     : 1,
        quote:     (typeof editingQuoteNumber !== 'undefined' && editingQuoteNumber) ? editingQuoteNumber : null,
        chain:     (typeof editingChain !== 'undefined') ? editingChain : {},   // RT10
        // Replay-mode edits (legacy records, no ui_snapshot) recompute from the
        // PINNED saved result, not the live stores — the pins must ride along,
        // or the rebind would recompute from defaults and an Overwrite would
        // silently corrupt the quote (and stamp a wrong snapshot onto it).
        replay:             (typeof editReplay           !== 'undefined' && editReplay)           ? editReplay           : null,
        body_var_overrides: (typeof editBodyVarOverrides !== 'undefined' && editBodyVarOverrides) ? editBodyVarOverrides : null,
      } : null,
    }));
  } catch(_) {}
}

async function _restoreReturnState(tid) {
  // Peek the flag — do NOT consume it: restoreOverridesFromSession (inside
  // loadBOM) consumes it for the price-override leg of the same round-trip.
  if (!sessionStorage.getItem('_calc_return')) return false;
  let st = null;
  try { st = JSON.parse(sessionStorage.getItem(RETURN_STATE_KEY) || 'null'); } catch(_) {}
  sessionStorage.removeItem(RETURN_STATE_KEY);   // one-shot, even on mismatch
  if (!st || String(st.trailer_id) !== String(tid)) return false;
  if (st.user_id !== undefined && typeof CURRENT_USER_ID !== 'undefined'
      && st.user_id !== CURRENT_USER_ID) return false;
  if (!st.ts || (Date.now() - st.ts) > RETURN_STATE_TTL_MS) return false;   // stale detour — fresh load

  // Pre-seed the selection stores BEFORE loadBOM so preserveInputs:true keeps
  // the user's in-flight state instead of the trailer defaults — the same
  // pre-seed the ?edit= reopen path performs.
  try {
    localStorage.setItem(`body_opt_sel_${tid}`, JSON.stringify(st.body_option_selections || {}));
    localStorage.setItem(`drd_srd_${tid}`,      JSON.stringify(st.drd_srd || {}));
  } catch(_) {}
  if (window.OptionalSections) {
    window.OptionalSections.saveEnabled(+tid,
      new Set((st.optional_sections_enabled || []).map(Number).filter(Number.isFinite)));
    window.OptionalSections.saveRowExcl(+tid, 'c1',
      new Set((st.optional_row_excl || []).map(Number).filter(Number.isFinite)));
  }
  bodyOptionSelections = { ...(st.body_option_selections || {}) };
  drdSrdEnabled        = { ...(st.drd_srd || {}) };

  // Dims / margin / ratio / customer / chassis / discount — the existing
  // last-session restore (saved by _saveReturnState at navigation time). It
  // also runs loadBOM({preserveInputs:true}), which restores the price
  // overrides via the _calc_return flag. Its v2 skip of body selections is
  // fine: they were seeded above and are hard-restored below.
  // GUARD: LAST_SESSION_KEY is one SHARED localStorage key — another calculator
  // tab (or Costings 2) may have overwritten it with a DIFFERENT trailer during
  // the admin detour, and restoreLastSession restores whatever trailer IT
  // holds (it would flip the select away from the URL's tid — a chimera
  // costing). Only trust it when it still holds THIS trailer; otherwise fall
  // back to a plain trailer-defaults load — the localStorage pre-seed above
  // still feeds loadBodyOptSel, and the draft stores are hard-restored below,
  // so the body/insulation state survives even on the degraded path.
  let sessTrailerOk = false;
  try {
    const _sess = JSON.parse(localStorage.getItem(LAST_SESSION_KEY) || 'null');
    sessTrailerOk = !!_sess && String(_sess.trailer_type_id) === String(tid);
  } catch(_) {}
  const ok = sessTrailerOk ? await restoreLastSession() : false;
  if (!ok) await loadBOM();

  // Restore the configurator draft stores AFTER loadBOM's one-time seed and
  // pin the trailer — mirrors the ?edit= reopen path. Without the pin the
  // next renderBodyOptionsFromDraft re-seeds from the server draft and the
  // body panel snaps back to defaults.
  // RT8 — laid OVER today's seeded defaults (the overlay rule, RT8_RULING_1): an option group created since the
  // detour keeps its template default instead of ending up with nothing selected.
  if (typeof _draftFlagStateTrailer !== 'undefined') _draftFlagStateTrailer = +tid;
  _applyOptionState(_overlaySnapshot(_captureOptionState(), {
    body_option_selections: st.body_option_selections, drd_srd: st.drd_srd,
    draft_flag_state: st.draft_flag_state, draft_category_radio: st.draft_category_radio,
    draft_masterless_cat: st.draft_masterless_cat, draft_folder: st.draft_folder,
  }));
  // RT2 — the quote's own foam grade and thicknesses come back on BOTH paths
  // (the degraded plain loadBOM() above starts a fresh overlay + the body default).
  if (st.insulation_foam) insulationFoam = normaliseInsFoam(st.insulation_foam);
  if (st.quote_vars && typeof st.quote_vars === 'object') {
    _resetQuoteVars(tid);
    quoteVarOverlay = { ...st.quote_vars };
    _reapplyQuoteVars();
  }

  // Re-bind an in-flight EDIT so saving still offers overwrite-or-revision on
  // the original record instead of silently forking a new costing. The replay
  // pins (legacy records) and the saved body-variable pins ride the payload —
  // without them the recompute would run from defaults and an Overwrite would
  // corrupt the quote.
  if (st.capture_for_user_id != null && typeof setCaptureFor === 'function') {
    setCaptureFor(st.capture_for_user_id, st.capture_for_username);
  }
  if (st.editing && st.editing.record_id && typeof editingRecordId !== 'undefined') {
    editingRecordId    = st.editing.record_id;
    editingVersion     = st.editing.version || 1;
    editingQuoteNumber = st.editing.quote || null;
    editingChain       = st.editing.chain || {};   // RT10
    if (typeof editReplay !== 'undefined' && st.editing.replay) editReplay = st.editing.replay;
    if (typeof editBodyVarOverrides !== 'undefined' && st.editing.body_var_overrides)
      editBodyVarOverrides = st.editing.body_var_overrides;
    try {
      if (typeof showEditBanner === 'function')
        showEditBanner({ customer_id: document.getElementById('cust-select')?.value || null });
    } catch(_) {}
  }

  try { renderBodyOptions(bomData); } catch(_) {}
  if (typeof refreshBomDisplay === 'function') refreshBomDisplay();
  scheduleCalc();
  return true;
}

// ── Context menu ──────────────────────────────────────
function showCtxMenu(e, materialId, materialName, originalPrice, bomId, formula) {
  e.preventDefault();
  const menu = document.getElementById('bom-ctx-menu');
  document.getElementById('ctx-menu-mat').textContent = materialName;
  menu.dataset.materialId    = materialId;
  menu.dataset.materialName  = materialName;
  menu.dataset.originalPrice = originalPrice;
  menu.dataset.bomId         = bomId || '';
  menu.dataset.formula       = formula || '';
  // RT8 — a frozen quote prices from its saved lines: the template edits (permanent price, section price, formula)
  // would not reach it, so only the quote-only price stays on the menu
  const _tplLocked = !!(frozen || _frozenReadOnly);
  ['ctx-edit-permanent-section-item', 'ctx-edit-permanent-item', 'ctx-edit-formula-item'].forEach(id => {
    const it = document.getElementById(id);
    if (it && _tplLocked) it.style.display = 'none';
  });
  // When already overridden, show the existing override price in the modal
  const ovKey = String(bomId || '');
  if (priceOverrides[ovKey]) {
    menu.dataset.originalPrice = priceOverrides[ovKey].originalPrice;
  }
  // Show/hide formula option only when we have a BOM record to edit
  document.getElementById('ctx-edit-formula-item').style.display = bomId ? 'flex' : 'none';
  // RT13 — "Edit quantity for this quote" changes a CALCULATED line, so it shows only on one; a quote that opened
  // read-only changes nothing until it is re-priced
  const _qItem = document.getElementById('ctx-edit-qty-item');
  if (_qItem) _qItem.style.display = (!_frozenReadOnly && _qtyLine(bomId)) ? 'flex' : 'none';
  // Render off-screen first so we can measure the real height, then position.
  menu.style.left    = '-9999px';
  menu.style.top     = '-9999px';
  menu.style.display = 'block';

  const mw  = menu.offsetWidth  || 240;
  const mh  = menu.offsetHeight || 160;
  const W   = window.innerWidth;
  const H   = window.innerHeight;
  const GAP = 4;

  // Default: open below-right of cursor; flip sides if it would clip the viewport.
  let x = e.clientX;
  let y = e.clientY + GAP;
  if (x + mw > W) x = e.clientX - mw;
  if (y + mh > H) y = e.clientY - mh - GAP;

  menu.style.left = Math.max(0, x) + 'px';
  menu.style.top  = Math.max(0, y) + 'px';
}

function hideCtxMenu() {
  document.getElementById('bom-ctx-menu').style.display = 'none';
}

function ctxEditQuoteOnly() {
  const menu = document.getElementById('bom-ctx-menu');
  const { materialId, materialName, originalPrice, bomId } = menu.dataset;
  hideCtxMenu();
  openQuotePriceModal(bomId, materialId, materialName, parseFloat(originalPrice));
}

// RT13 — the calculated line a quantity for this quote applies to (a BOM row's line in the last result)
function _qtyLine(bomId) {
  if (!bomId || !lastResult || !Array.isArray(lastResult.items)) return null;
  return lastResult.items.find(it => it && !it.free_hand && it.bom_id != null && String(it.bom_id) === String(bomId)) || null;
}

function ctxEditQuantity() {
  const menu = document.getElementById('bom-ctx-menu');
  const { bomId, materialName } = menu.dataset;
  hideCtxMenu();
  openQuoteQtyModal(bomId, materialName);
}

// RT13 — "Edit quantity for this quote" (mock-up 04): the quantity the template calculates, the number to cost
// instead, and the reason (5+, the audit trail). No price is shown here.
function openQuoteQtyModal(bomId, materialName) {
  const line = _qtyLine(bomId);
  if (!line) { toast('Calculate the quote first, then change the quantity on its line.', 'warn'); return; }
  const key  = String(bomId);
  const ov   = qtyOverrides[key];
  const calc = line.qty_override != null ? line.qty_calculated : line.quantity;
  const unit = line.unit || '';
  document.getElementById('qqty-mat-name').textContent = materialName || line.material || '';
  document.getElementById('qqty-current').textContent  = fmtNum(calc, 3) + (unit ? ' ' + unit : '');
  document.getElementById('qqty-unit').textContent     = unit;
  const inp = document.getElementById('qqty-input');
  inp.value = ov ? ov.qty : (+Number(line.quantity).toFixed(4));
  const reasonEl = document.getElementById('qqty-reason');
  reasonEl.value = ov ? (ov.reason || '') : '';
  reasonEl.classList.remove('input-error');
  inp.classList.remove('input-error');
  const hint = document.getElementById('qqty-reason-hint');
  hint.style.color = '';
  hint.textContent = 'Required — minimum 5 characters. Saved with the quote and shown as a tooltip on the line item.';
  const revert = document.getElementById('qqty-revert');
  revert.style.display = ov ? '' : 'none';
  revert.textContent = '↺ Revert to calculated (' + fmtNum(calc, 3) + ')';
  const modal = document.getElementById('modal-quote-qty');
  modal.dataset.bomId = key;
  modal.classList.remove('hidden');
  setTimeout(() => inp.select(), 80);
}

function saveQuoteQty() {
  const modal    = document.getElementById('modal-quote-qty');
  const bomId    = modal.dataset.bomId;
  const inp      = document.getElementById('qqty-input');
  const reasonEl = document.getElementById('qqty-reason');
  const hint     = document.getElementById('qqty-reason-hint');
  const raw      = String(inp.value || '').trim();
  const qty      = Number(raw);
  const reason   = (reasonEl.value || '').trim();
  if (!bomId) { toast('BOM row not identified', 'warn'); return; }
  if (raw === '' || !Number.isFinite(qty) || qty < 0) {
    inp.classList.add('input-error');
    toast('Enter a quantity of 0 or more', 'warn');
    inp.focus();
    return;
  }
  if (reason.length < 5) {
    reasonEl.classList.add('input-error');
    hint.style.color = 'var(--red)';
    hint.textContent = 'Reason is required (minimum 5 characters).';
    reasonEl.focus();
    return;
  }
  qtyOverrides[bomId] = { qty: +qty.toFixed(4), reason };
  closeModal('modal-quote-qty');
  saveOverridesToSession();
  _scrollToBomId = bomId;
  if (bomData.length) runCalc();
}

function revertQuoteQty() {
  const modal = document.getElementById('modal-quote-qty');
  const bomId = modal.dataset.bomId;
  delete qtyOverrides[bomId];
  closeModal('modal-quote-qty');
  saveOverridesToSession();
  _scrollToBomId = bomId;
  if (bomData.length) runCalc();
}

// RT13 — the quote's quantities as the wire carries them: {bomId: number} + {bomId: reason}
function _qtyOverridesPayload() {
  const qty = {}, why = {};
  Object.entries(qtyOverrides || {}).forEach(([bid, o]) => {
    if (!o || o.qty == null) return;
    qty[bid] = +o.qty;
    why[bid] = o.reason || '';
  });
  return { qty, why };
}

// RT13 — restore the quote's quantities on Edit / recall: the UI snapshot, else the saved by-BOM map + reasons
function _restoreQtyOverrides(snapQty, savedQty, savedReasons) {
  qtyOverrides = {};
  const src = (snapQty && typeof snapQty === 'object' && Object.keys(snapQty).length) ? snapQty : null;
  if (src) {
    Object.entries(src).forEach(([bid, o]) => {
      if (o && o.qty != null) qtyOverrides[String(bid)] = { qty: +o.qty, reason: o.reason || '' };
    });
    return;
  }
  Object.entries(savedQty || {}).forEach(([bid, q]) => {
    if (q == null) return;
    qtyOverrides[String(bid)] = { qty: +q, reason: (savedReasons && savedReasons[bid]) || '' };
  });
}

function ctxEditPermanentSection() {
  const menu = document.getElementById('bom-ctx-menu');
  const { bomId, materialName, materialId } = menu.dataset;
  console.log('[ctxEditPermanentSection]', { bomId, materialId, materialName, bomDataLen: bomData.length, sampleBom: bomData[0] });
  hideCtxMenu();
  if (!bomId) {
    // Last-ditch fallback: single unambiguous match by materialId
    const matches = bomData.filter(b => String(b.material_id) === String(materialId));
    console.log('[ctxEditPermanentSection] fallback matches:', matches.length, matches.map(m => ({id:m.id, sect:m.bom_section})));
    if (matches.length === 1) {
      return _openSectionPriceModal(matches[0], materialName);
    }
    toast(`BOM row not identified (mid=${materialId}, matches=${matches.length})`, 'warn');
    return;
  }
  const row = bomData.find(b => String(b.id) === String(bomId));
  if (!row) { toast('BOM row not found in memory', 'warn'); return; }
  _openSectionPriceModal(row, materialName);
}

async function _openSectionPriceModal(row, materialName) {
  const isSkin   = !!row.skin_formula_id;
  const isTaping = !!row.taping_block_id;
  const isFloor  = !!row.floor_plate_id;
  const isCleat  = !!row.mounting_cleat_id;
  const isComputed = isSkin || isTaping || isFloor || isCleat;

  document.getElementById('sprice-mat-name').textContent = materialName || row.material_name || '';
  document.getElementById('sprice-section').textContent  = 'Section: ' + (row.bom_section || row.category || '—');

  // Computed-priced row — show appropriate notice, hide editor
  document.getElementById('sprice-skin-notice').style.display   = isSkin   ? '' : 'none';
  document.getElementById('sprice-taping-notice').style.display = isTaping ? '' : 'none';
  document.getElementById('sprice-floor-notice').style.display  = isFloor  ? '' : 'none';
  document.getElementById('sprice-cleat-notice').style.display  = isCleat  ? '' : 'none';
  document.getElementById('sprice-edit-panel').style.display    = isComputed ? 'none' : '';
  document.getElementById('sprice-clear-btn').style.display     = isComputed ? 'none' : '';
  document.getElementById('sprice-save-btn').style.display      = isComputed ? 'none' : '';
  document.getElementById('sprice-cancel-btn').textContent      = isComputed ? 'Close' : 'Cancel';

  document.getElementById('sprice-skin-edit-btn-wrap').style.display   = (isSkin   && canEditRecipes) ? '' : 'none';
  document.getElementById('sprice-taping-edit-btn-wrap').style.display = (isTaping && canEditRecipes) ? '' : 'none';

  if (isSkin) {
    document.getElementById('sprice-skin-name').textContent = row.skin_formula_name || 'Skin Formula';
  } else if (isTaping) {
    document.getElementById('sprice-taping-name').textContent = row.taping_block_name || 'Taping Block';
  } else if (isFloor) {
    document.getElementById('sprice-floor-name').textContent = row.floor_plate_name || 'Floor Plate';
  } else if (isCleat) {
    document.getElementById('sprice-cleat-name').textContent = row.mounting_cleat_name || 'Mounting Cleat';
  } else {
    const matPrice      = row.material_price ?? row.price;
    const hasOverride   = row.unit_price_override != null;
    document.getElementById('sprice-material').textContent      = fmt(matPrice);
    document.getElementById('sprice-original-price').textContent = fmt(matPrice);
    document.getElementById('sprice-override-banner').style.display   = hasOverride ? '' : 'none';
    document.getElementById('sprice-nooverride-line').style.display   = hasOverride ? 'none' : '';
    const clearBtn = document.getElementById('sprice-clear-btn');
    if (clearBtn) {
      clearBtn.textContent = hasOverride
        ? `↩ Restore to ${fmt(matPrice)}`
        : 'Clear override';
    }
    const inp = document.getElementById('sprice-input');
    inp.value = hasOverride ? row.unit_price_override : (row.price ?? '');
    setTimeout(() => inp.select(), 80);
  }

  const modal = document.getElementById('modal-section-price');
  modal.dataset.bomId = String(row.id);
  modal.dataset.ttId  = document.getElementById('trailer-select')?.value || '';
  modal.classList.remove('hidden');

  // ── Shared body-types list ────────────────────────────────────────────────
  const usageWrap = document.getElementById('sprice-usage-wrap');
  const usageList = document.getElementById('sprice-usage-list');
  usageWrap.style.display = 'none';
  usageList.innerHTML = '';
  const matId = row.material_id;
  if (matId) {
    usageList.innerHTML = '<span style="color:var(--text-dim);font-size:11px">Loading…</span>';
    try {
      const usage = await api('GET', `/api/materials/${matId}/trailer-usage`);
      const currentTid = String(modal.dataset.ttId || '');
      // Exclude the currently open trailer so the list only shows OTHER body types.
      const others = usage.filter(u => String(u.trailer_id) !== currentTid);
      if (others.length) {
        usageWrap.style.display = '';
        usageList.innerHTML = others.map(u => {
          const catLabel = u.bom_section ? `<span style="display:block;font-size:10px;color:var(--text-dim);margin-top:1px">${escHtml(u.bom_section)}</span>` : '';
          const priceBlock = u.has_override
            ? `<span style="color:var(--blue-hi)">R ${Number(u.effective_price).toFixed(2)}<span style="margin-left:4px;font-size:9px;font-weight:700;letter-spacing:.4px">⊞OVR</span></span><span style="display:block;font-size:10px;color:var(--text-dim);text-decoration:line-through">R ${Number(u.base_price).toFixed(2)}</span>`
            : `<span style="color:var(--text-dim)">R ${Number(u.effective_price).toFixed(2)}</span>`;
          return `<div style="display:flex;justify-content:space-between;align-items:flex-start;padding:3px 0;border-bottom:1px solid var(--border)">
            <span style="color:var(--text)">${escHtml(u.trailer_name)}${catLabel}</span>
            <span style="font-family:var(--font-mono);text-align:right;white-space:nowrap;padding-left:8px">${priceBlock}</span>
          </div>`;
        }).join('');
      }
    } catch(_) {
      usageList.innerHTML = '';
    }
  }
}

async function saveSectionPrice() {
  const modal = document.getElementById('modal-section-price');
  const bomId = modal.dataset.bomId;
  const newPrice = parseFloat(document.getElementById('sprice-input').value);
  if (isNaN(newPrice) || newPrice < 0) { toast('Enter a valid price', 'warn'); return; }
  try {
    await api('PUT', `/api/bom/${bomId}`, { unit_price_override: newPrice });
    closeModal('modal-section-price');
    toast('Section price saved', 'success');
    // Drop any in-session override for this row so the new permanent price shows
    delete priceOverrides[String(bomId)];
    saveOverridesToSession();
    await loadBOM({ preserveInputs: true });
  } catch(e) {
    toast('Save failed: ' + e.message, 'error');
  }
}

async function clearSectionPrice() {
  const modal = document.getElementById('modal-section-price');
  const bomId = modal.dataset.bomId;
  try {
    await api('PUT', `/api/bom/${bomId}`, { unit_price_override: null });
    closeModal('modal-section-price');
    toast('Override cleared', 'success');
    await loadBOM({ preserveInputs: true });
  } catch(e) {
    toast('Clear failed: ' + e.message, 'error');
  }
}

// v1.40.1 — keep in-calculator navigations inside the MES light skin. When this page is served
// skinned (path starts with /mes/, or ?skin=mes present), append skin=mes to same-app links so the
// destination — and the round-trip back — stays light instead of dropping to the dark legacy app.
function _skinnify(url) {
  const inMes = location.pathname.startsWith('/mes/') ||
                new URLSearchParams(location.search).get('skin') === 'mes';
  if (!inMes || typeof url !== 'string' || !url.startsWith('/') ||
      url.startsWith('/mes/') || /[?&]skin=mes(?:&|$)/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + 'skin=mes';
}

function ctxEditPermanent() {
  const menu = document.getElementById('bom-ctx-menu');
  const { materialId, bomId, materialName } = menu.dataset;
  hideCtxMenu();

  // Check if this row is skin-formula, taping-block, floor-plate or mounting-cleat priced
  const row      = bomData.find(b => String(b.id) === String(bomId));
  const isSkin   = !!(row?.skin_formula_id);
  const isTaping = !!(row?.taping_block_id);
  const isFloor  = !!(row?.floor_plate_id);
  const isCleat  = !!(row?.mounting_cleat_id);

  const tid = document.getElementById('trailer-select').value;
  const returnUrl = encodeURIComponent(_skinnify(`/calculator${tid ? '?trailer=' + tid : ''}`));
  const destUrl = _skinnify(`/admin/materials?edit=${materialId}&return=${returnUrl}`);

  if (isSkin) {
    document.getElementById('skinwarn-mat-name').textContent     = materialName || row?.material_name || '';
    document.getElementById('skinwarn-formula-name').textContent = row.skin_formula_name || 'Skin Formula';
    const warn = document.getElementById('modal-skin-perm-warning');
    warn.dataset.destUrl = destUrl;
    warn.dataset.ttId    = tid || '';
    warn.classList.remove('hidden');
    return;
  }

  if (isTaping) {
    document.getElementById('tapingwarn-mat-name').textContent  = materialName || row?.material_name || '';
    document.getElementById('tapingwarn-block-name').textContent = row.taping_block_name || 'Taping Block';
    const warn = document.getElementById('modal-taping-perm-warning');
    warn.dataset.destUrl = destUrl;
    warn.classList.remove('hidden');
    return;
  }

  if (isFloor) {
    document.getElementById('floorwarn-mat-name').textContent   = materialName || row?.material_name || '';
    document.getElementById('floorwarn-plate-name').textContent = row.floor_plate_name || 'Floor Plate';
    const warn = document.getElementById('modal-floor-perm-warning');
    warn.dataset.destUrl = destUrl;
    warn.dataset.ttId    = tid || '';
    warn.classList.remove('hidden');
    return;
  }

  if (isCleat) {
    document.getElementById('cleatwarn-mat-name').textContent   = materialName || row?.material_name || '';
    document.getElementById('cleatwarn-cleat-name').textContent = row.mounting_cleat_name || 'Mounting Cleat';
    const warn = document.getElementById('modal-cleat-perm-warning');
    warn.dataset.destUrl = destUrl;
    warn.dataset.ttId    = tid || '';
    warn.classList.remove('hidden');
    return;
  }

  _armReturnTrip();   // WO v1.39.9 — arm at the navigation point, never before a cancellable modal
  window.location.href = destUrl;
}

function proceedToMaterialEdit() {
  const warn = document.getElementById('modal-skin-perm-warning');
  const destUrl = warn.dataset.destUrl;
  closeModal('modal-skin-perm-warning');
  _armReturnTrip();   // WO v1.39.9
  window.location.href = destUrl;
}

function showMeHowSkinUnlink() {
  const warn = document.getElementById('modal-skin-perm-warning');
  const ttId  = warn.dataset.ttId || '';
  const back  = encodeURIComponent(window.location.href);
  closeModal('modal-skin-perm-warning');
  window.location.href = _skinnify(`/admin/templates?tour=skin-unlink&tt=${ttId}&type=skin&back=${back}`);
}

function showMeHowFromSpriceModal() {
  const modal  = document.getElementById('modal-section-price');
  const ttId   = modal.dataset.ttId || '';
  const back   = encodeURIComponent(window.location.href);
  const isTaping = document.getElementById('sprice-taping-notice')?.style.display !== 'none';
  const isFloor  = document.getElementById('sprice-floor-notice')?.style.display !== 'none';
  const isCleat  = document.getElementById('sprice-cleat-notice')?.style.display !== 'none';
  const type   = isTaping ? 'taping' : isFloor ? 'floor' : isCleat ? 'cleat' : 'skin';
  closeModal('modal-section-price');
  window.location.href = _skinnify(`/admin/templates?tour=skin-unlink&tt=${ttId}&type=${type}&back=${back}`);
}

function proceedToMaterialEditFromFloor() {
  const warn = document.getElementById('modal-floor-perm-warning');
  const destUrl = warn.dataset.destUrl;
  closeModal('modal-floor-perm-warning');
  _armReturnTrip();   // WO v1.39.9
  window.location.href = destUrl;
}

function showMeHowFloorUnlink() {
  const warn = document.getElementById('modal-floor-perm-warning');
  const ttId  = warn.dataset.ttId || '';
  const back  = encodeURIComponent(window.location.href);
  closeModal('modal-floor-perm-warning');
  window.location.href = _skinnify(`/admin/templates?tour=skin-unlink&tt=${ttId}&type=floor&back=${back}`);
}

function proceedToMaterialEditFromCleat() {
  const warn = document.getElementById('modal-cleat-perm-warning');
  const destUrl = warn.dataset.destUrl;
  closeModal('modal-cleat-perm-warning');
  _armReturnTrip();   // WO v1.39.9
  window.location.href = destUrl;
}

function showMeHowCleatUnlink() {
  const warn = document.getElementById('modal-cleat-perm-warning');
  const ttId  = warn.dataset.ttId || '';
  const back  = encodeURIComponent(window.location.href);
  closeModal('modal-cleat-perm-warning');
  window.location.href = _skinnify(`/admin/templates?tour=skin-unlink&tt=${ttId}&type=cleat&back=${back}`);
}

function proceedToMaterialEditFromTaping() {
  const warn = document.getElementById('modal-taping-perm-warning');
  const destUrl = warn.dataset.destUrl;
  closeModal('modal-taping-perm-warning');
  _armReturnTrip();   // WO v1.39.9
  window.location.href = destUrl;
}

let _formulaLibraryCache = null;

async function _loadFormulaLibrary() {
  const sel = document.getElementById('formula-library-select');
  const status = document.getElementById('formula-library-status');
  if (_formulaLibraryCache) {
    _populateFormulaLibrarySelect(_formulaLibraryCache);
    return;
  }
  status.textContent = 'loading…';
  try {
    _formulaLibraryCache = await api('GET', '/api/formulas');
    _populateFormulaLibrarySelect(_formulaLibraryCache);
    status.textContent = '';
  } catch(e) {
    status.textContent = 'could not load library';
  }
}

function _populateFormulaLibrarySelect(formulas) {
  const sel = document.getElementById('formula-library-select');
  sel.innerHTML = '<option value="">— select a saved formula —</option>';
  formulas.forEach(f => {
    const opt = document.createElement('option');
    opt.value = f.expression;
    opt.dataset.desc = f.description || '';
    opt.textContent = f.name + (f.description ? '  —  ' + f.description : '');
    sel.appendChild(opt);
  });
}

function applyLibraryFormula(sel) {
  const expr = sel.value;
  const desc = sel.selectedOptions[0]?.dataset.desc || '';
  document.getElementById('formula-library-desc').textContent = expr ? desc : '';
  if (!expr) return;
  formulaInsert(expr);
  sel.value = '';  // reset picker so user can re-pick same formula if needed
  document.getElementById('formula-library-desc').textContent = '';
  _updateResolvedFormulaVars();
}

function ctxEditFormula() {
  const menu = document.getElementById('bom-ctx-menu');
  const { bomId, formula, materialName } = menu.dataset;
  hideCtxMenu();
  if (!bomId) return;
  document.getElementById('formula-edit-mat-name').textContent = materialName;
  const inp = document.getElementById('formula-edit-input');
  inp.value = formula || '';
  document.getElementById('formula-library-desc').textContent = '';
  const modal = document.getElementById('modal-formula-edit');
  modal.dataset.bomId = bomId;
  modal.dataset.materialName = materialName;
  modal.classList.remove('hidden');
  _loadFormulaLibrary();
  // Pull global variables in if we haven't already (modal can be opened
  // before any /api/calculate has populated lastGlobalVars).
  _ensureGlobalVarsLoaded().then(() => {
    _renderFormulaBodyVariableChips();
    _updateResolvedFormulaVars();
  });
  _renderFormulaBodyVariableChips();
  _updateResolvedFormulaVars();
  setTimeout(() => { inp.focus(); inp.select(); }, 80);
}

function _bodyVariablesFromBom() {
  // Collect Body Variables from bomData (calculator's cached BOM)
  const out = [];
  (typeof bomData !== 'undefined' ? bomData : []).forEach(b => {
    if (b.is_body_option && b.variable_value != null && b.material_name) {
      out.push({ name: b.material_name, value: Number(b.variable_value) });
    }
  });
  // De-dupe by name (multiple templates could share names but we're per-trailer here)
  const seen = new Set();
  return out.filter(v => seen.has(v.name) ? false : seen.add(v.name));
}

// v1.53.1 — uppercased, trimmed names of this body's MASTER body variables:
// exactly _bodyVariablesFromBom()'s set (is_body_option rows with a non-null
// variable_value), which mirrors the server's _build_body_variables keys. A
// draft flag carrying one of these names is master-bound — its thickness lives
// on the BOM row's variable_value, so the draft-flag channel must never speak
// for it. Shared by every draft-flag-variable consumer so they cannot drift.
function _masterBodyVarNameSet() {
  return new Set(_bodyVariablesFromBom().map(v => String(v.name).trim().toUpperCase()));
}

// v1.53 — the current trailer's draft FLAG names as formula variables. On
// draft bodies (Manni RIGIDS CB class) these are the {SECTION EPS}/{SECTION
// PU} tokens the pair-deduction formulas reference. Unset is a DEFINED state
// (value 0): the unselected side of a pair, or a thickness not yet entered —
// so the calc payload sends explicit zeros and neither the engine's unknown-
// token warning nor the formula editor's "will resolve to 0 ⚠" applies to
// them.
// v1.53.1 — a flag named after a MASTER body variable is excluded here (the
// single choke point for the calc payload, the editor resolver and the teal
// chips). Master-bound v2 bodies (FREEZER 2.3 METER class) name their Explorer
// flags after the master rows, and an explicit 0 for such a name overlaid the
// real variable_value server-side (_apply_body_variable_overrides) and in the
// resolver — thicknesses read 0.000 and radio flips never moved the totals.
// Read-time filtering also makes master-named entries already parked in
// draftFlagVars (cfg_user_state, a snapshot's draft_flag_vars) inert; an
// edit's pinned saved body_variables (editBodyVarOverrides) are deliberately
// untouched — saved-quote replay reproduces its saved figures. Name-only flags
// (no master, or a master whose variable_value is NULL) keep the
// value-or-explicit-0 contract.
function _draftFlagVariables() {
  const tidVal = document.getElementById('trailer-select')?.value;
  if (!tidVal || _draftFlagStateTrailer !== +tidVal) return [];
  const draft = _readSettingsDraft(+tidVal);
  if (!draft || !draft.nodes) return [];
  const masterNames = _masterBodyVarNameSet();
  const out = [];
  const seen = new Set();
  Object.values(draft.nodes).forEach(n => {
    if (!n || n.type !== 'flag') return;
    const name = (n.flagBindingName || n.label || '').trim();
    if (!name || seen.has(name.toUpperCase()) || masterNames.has(name.toUpperCase())) return;
    seen.add(name.toUpperCase());
    const v = Number(draftFlagVars[name]);
    const set = Number.isFinite(v) && v > 0;
    out.push({ name, value: set ? v : 0, set });
  });
  return out;
}

function _renderFormulaBodyVariableChips() {
  const wrap = document.getElementById('formula-edit-bv-section');
  const list = document.getElementById('formula-edit-bv-chips');
  if (!wrap || !list) return;
  const vars = _bodyVariablesFromBom();
  const flags = _draftFlagVariables()
    .sort((a, b) => a.name.localeCompare(b.name));
  const globals = Object.entries(lastGlobalVars || {})
    .map(([name, value]) => ({name, value: Number(value)}))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!vars.length && !flags.length && !globals.length) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'block';
  const chip = (v, opts) => {
    const tok = `{${v.name}}`;
    const safeTok = tok.replace(/'/g, "\\'");
    const unit = opts.unitSuffix || '';
    return `<button type="button" class="btn btn-outline btn-sm"
      ondblclick='formulaInsertVariable(${JSON.stringify(safeTok)})'
      onclick='formulaInsertVariable(${JSON.stringify(safeTok)})'
      title="${escHtml(tok)} = ${v.value.toFixed(3)}${unit}  ·  ${opts.tooltipLabel}"
      style="font-family:var(--font-mono);font-size:11px;padding:3px 8px;border-color:${opts.borderColor};color:${opts.textColor};background:transparent">
      ${escHtml(tok)} <span style="opacity:.65;margin-left:3px;font-size:10px">${v.value.toFixed(3)}</span>
    </button>`;
  };
  // Body variables (blue), then draft flag variables (teal), then globals
  // (purple) so the user can see all three vocabularies.
  list.innerHTML = [
    ...vars.map(v => chip(v, {borderColor:'#388bfd', textColor:'#58a6ff', unitSuffix:' m', tooltipLabel:'body variable — click to insert'})),
    ...flags.map(f => chip(f, {borderColor:'#2f6f5a', textColor:'#56b08a', unitSuffix:' m', tooltipLabel:'explorer flag thickness (set per costing; unset = 0) — click to insert'})),
    ...globals.map(g => chip(g, {borderColor:'#a371f7', textColor:'#a371f7', unitSuffix:'', tooltipLabel:'global variable — click to insert'})),
  ].join('');
}

// Lazy-fetch global variables when the formula edit modal opens before any
// /api/calculate has run (so lastGlobalVars is still empty). Best-effort —
// any failure leaves lastGlobalVars empty and {Waste}-style tokens fall back
// to 0 ⚠ in the resolver.
async function _ensureGlobalVarsLoaded() {
  if (lastGlobalVars && Object.keys(lastGlobalVars).length) return;
  try {
    const res = await fetch('/api/global-variables', { credentials: 'same-origin' });
    if (!res.ok) return;
    const arr = await res.json();
    if (Array.isArray(arr)) {
      lastGlobalVars = {};
      arr.forEach(g => { if (g && g.name != null) lastGlobalVars[g.name] = Number(g.value) || 0; });
    }
  } catch(_) {}
}

function formulaInsertVariable(token) {
  formulaInsert(token);
  _updateResolvedFormulaVars();
}

function _buildFormulaContextJs() {
  const L = parseFloat(document.getElementById('f-length')?.value) || 0;
  const W = parseFloat(document.getElementById('f-width')?.value)  || 0;
  const H = parseFloat(document.getElementById('f-height')?.value) || 0;
  const wall_area = L * H * 2;
  const roof_area = L * W;
  const floor_area = L * W;
  const front_rear_area = W * H * 2;
  return {
    length: L, width: W, height: H,
    wall_area, roof_area, floor_area, front_rear_area,
    surface_area: wall_area + roof_area + floor_area + front_rear_area,
    total_panel_area: wall_area + roof_area + front_rear_area,
    volume: L * W * H,
    floor_thickness: 0, panel_thickness: 0, insulation_thickness: 0,
    num_doors: 1, num_axles: 2,
  };
}

function _evalFormulaJs(expr, ctx) {
  // Tiny shunting-yard evaluator — CSP-safe (no eval / new Function).
  // Grammar: numbers, identifiers, () [ ], operators + - * / **, unary -,
  // and the whitelisted functions abs/round/min/max/sqrt/ceil/floor with
  // comma-separated args.
  const FUNCS = {
    abs: Math.abs, round: Math.round, min: Math.min, max: Math.max,
    sqrt: Math.sqrt, ceil: Math.ceil, floor: Math.floor,
  };
  const PREC = { '+': 1, '-': 1, '*': 2, '/': 2, '**': 3, 'u-': 4 };
  const RIGHT = { '**': true, 'u-': true };

  // Tokenize
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      tokens.push({ t: 'num', v: parseFloat(expr.slice(i, j)) });
      i = j; continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j++;
      tokens.push({ t: 'id', v: expr.slice(i, j) });
      i = j; continue;
    }
    if (ch === '*' && expr[i+1] === '*') { tokens.push({ t: 'op', v: '**' }); i += 2; continue; }
    if ('+-*/'.includes(ch)) { tokens.push({ t: 'op', v: ch }); i++; continue; }
    if (ch === '(' || ch === ')' || ch === ',') { tokens.push({ t: ch }); i++; continue; }
    return null; // unknown character
  }

  // Shunting-yard → RPN, with unary-minus detection
  const out = [], ops = [];
  let prev = null;
  for (const tok of tokens) {
    if (tok.t === 'num') { out.push(tok); }
    else if (tok.t === 'id') { ops.push(tok); }
    else if (tok.t === ',') {
      while (ops.length && ops[ops.length-1].t !== '(') out.push(ops.pop());
      if (!ops.length) return null;
    }
    else if (tok.t === 'op') {
      // Unary minus if at start, after another op, or after '('
      let opv = tok.v;
      if (opv === '-' && (!prev || prev.t === 'op' || prev.t === '(' || prev.t === ',')) opv = 'u-';
      const p = PREC[opv];
      while (ops.length) {
        const top = ops[ops.length-1];
        if (top.t === '(') break;
        if (top.t === 'id') { out.push(ops.pop()); continue; }
        const tp = PREC[top.v];
        if (tp == null) break;
        if (tp > p || (tp === p && !RIGHT[opv])) out.push(ops.pop());
        else break;
      }
      ops.push({ t: 'op', v: opv });
    }
    else if (tok.t === '(') { ops.push(tok); }
    else if (tok.t === ')') {
      while (ops.length && ops[ops.length-1].t !== '(') out.push(ops.pop());
      if (!ops.length) return null;
      ops.pop(); // discard '('
      if (ops.length && ops[ops.length-1].t === 'id') out.push(ops.pop());
    }
    prev = tok;
  }
  while (ops.length) {
    const t = ops.pop();
    if (t.t === '(' || t.t === ')') return null;
    out.push(t);
  }

  // Evaluate RPN
  try {
    const stack = [];
    for (const tok of out) {
      if (tok.t === 'num') stack.push(tok.v);
      else if (tok.t === 'op') {
        if (tok.v === 'u-') stack.push(-stack.pop());
        else {
          const b = stack.pop(), a = stack.pop();
          switch (tok.v) {
            case '+': stack.push(a + b); break;
            case '-': stack.push(a - b); break;
            case '*': stack.push(a * b); break;
            case '/': stack.push(a / b); break;
            case '**': stack.push(a ** b); break;
            default: return null;
          }
        }
      }
      else if (tok.t === 'id') {
        // Identifier could be a variable or a function applied to top of stack
        if (FUNCS[tok.v]) {
          // Pop args until we find the matching '(' marker — tracked via arg count
          // Simpler: peek how many args via the next part of the stack — we treat
          // single-arg by default; for multi-arg (min/max) the user can use
          // them but min(a,b) compiles to two pushes followed by id(min).
          // We support 1- or 2-arg forms by checking how many numbers the
          // stack has — naive but works for our whitelisted fns.
          const fn = FUNCS[tok.v];
          if (fn.length === 0) { stack.push(fn()); }
          else if (fn.length === 1 || (tok.v !== 'min' && tok.v !== 'max')) {
            stack.push(fn(stack.pop()));
          } else {
            const b = stack.pop(), a = stack.pop();
            stack.push(fn(a, b));
          }
        } else if (ctx && ctx[tok.v] != null) {
          stack.push(ctx[tok.v]);
        } else {
          return null; // unknown identifier
        }
      }
    }
    if (stack.length !== 1) return null;
    const v = stack[0];
    return (typeof v === 'number' && isFinite(v)) ? v : null;
  } catch(_) { return null; }
}

function _updateResolvedFormulaVars() {
  const inp = document.getElementById('formula-edit-input');
  const wrap = document.getElementById('formula-edit-resolved');
  const list = document.getElementById('formula-edit-resolved-list');
  const result = document.getElementById('formula-edit-result');
  if (!inp || !wrap || !list) return;
  const rawExpr = inp.value || '';
  const tokens = [...new Set((rawExpr.match(/\{([^{}]+)\}/g) || []))];

  // Merge body variables AND global variables into the lookup — same precedence
  // rule as the server's calculate_bom (body vars win on a name collision). The
  // editor used to look at body vars only, which made tokens like {Waste} resolve
  // to 0 with a warning even though Waste is a defined global.
  // v1.53 — draft FLAG variables join the lookup last (they ride
  // body_variable_overrides server-side, which overlays body vars): the
  // {SECTION EPS}/{SECTION PU} pair tokens are DEFINED as 0 when unset, so
  // the editor must show them as flag variables, never as unknowns.
  const vars = _bodyVariablesFromBom();
  const lookup = {};
  Object.entries(lastGlobalVars || {}).forEach(([n, v]) => {
    if (n) lookup[n.toUpperCase()] = { name: n, value: Number(v), source: 'global' };
  });
  vars.forEach(v => { lookup[v.name.toUpperCase()] = { ...v, source: 'body' }; });
  _draftFlagVariables().forEach(f => {
    lookup[f.name.toUpperCase()] = { name: f.name, value: f.value, source: 'flag', set: f.set };
  });

  // Substitute {NAME} tokens with literal numbers, then eval against geometry context
  let expr = rawExpr;
  tokens.forEach(tok => {
    const inner = tok.slice(1, -1).trim().toUpperCase();
    const v = lookup[inner];
    expr = expr.split(tok).join(`(${v ? v.value : 0})`);
  });
  const total = _evalFormulaJs(expr, _buildFormulaContextJs());

  // Show panel if there are tokens OR the formula has any content (so users always see the result)
  if (!tokens.length && !rawExpr.trim()) { wrap.style.display = 'none'; return; }

  list.innerHTML = tokens.length ? tokens.map(tok => {
    const inner = tok.slice(1, -1).trim();
    const v = lookup[inner.toUpperCase()];
    if (v && v.source === 'flag') {
      const hint = v.set ? 'explorer flag thickness (this browser)' :
        'explorer flag thickness — unset in this browser, resolves to 0 (the unselected side of a pair is meant to)';
      return `<span style="display:inline-block;margin-right:12px" title="${hint}"><span style="color:#56b08a">${escHtml(tok)}</span> = <span style="color:var(--text)">${v.value.toFixed(3)} m</span></span>`;
    }
    if (v) {
      const unit = v.source === 'global' ? '' : ' m';
      const colour = v.source === 'global' ? '#a371f7' : '#58a6ff';
      return `<span style="display:inline-block;margin-right:12px"><span style="color:${colour}">${escHtml(tok)}</span> = <span style="color:var(--text)">${v.value.toFixed(3)}${unit}</span></span>`;
    } else {
      return `<span style="display:inline-block;margin-right:12px;color:#f0a500" title="No matching Body, Flag or Global Variable — will resolve to 0">${escHtml(tok)} = <span style="color:#f0a500">0 ⚠</span></span>`;
    }
  }).join('') : `<span style="opacity:.6">No body variables in this formula</span>`;

  if (result) {
    result.textContent = total != null ? `= ${total.toFixed(4)}` : '= —';
    result.style.color = total != null ? 'var(--text-head)' : 'var(--red, #c0392b)';
    result.title = total != null ? 'Live result with current dimensions and body variable values' : 'Formula could not be evaluated';
  }
  wrap.style.display = 'block';
}

function formulaInsert(token) {
  const inp = document.getElementById('formula-edit-input');
  const start = inp.selectionStart, end = inp.selectionEnd;
  const before = inp.value.slice(0, start), after = inp.value.slice(end);
  inp.value = before + token + after;
  inp.focus();
  inp.setSelectionRange(start + token.length, start + token.length);
}

async function saveFormulaEdit() {
  // RT8 — a frozen quote prices from its SAVED formulas: a template formula edit would not reach it
  if (frozen || _frozenReadOnly) {
    toast('This quote uses its saved formulas. Edit the template from Body Templates, then Update to today’s prices.', 'warn', 7000);
    return;
  }
  const modal = document.getElementById('modal-formula-edit');
  const bomId = modal.dataset.bomId;
  const newFormula = document.getElementById('formula-edit-input').value.trim();
  if (!bomId) return;
  try {
    await api('PUT', `/api/bom/${bomId}`, { formula_expression: newFormula });
    // Update bomData in memory so the formula sub-line reflects the change immediately
    const bItem = bomData.find(b => String(b.id) === String(bomId));
    if (bItem) bItem.formula = newFormula;
    closeModal('modal-formula-edit');
    toast('Formula updated', 'success');
    // Re-calculate; after render, scroll back to this BOM row
    _scrollToBomId = bomId;
    if (bomData.length) runCalc();
  } catch(err) {
    toast('Failed to save formula', 'error');
  }
}

function openQuotePriceModal(bomId, materialId, materialName, originalPrice) {
  const row      = bomData.find(b => String(b.id) === String(bomId));
  const isSkin   = !!(row?.skin_formula_id);
  const isTaping = !!(row?.taping_block_id);
  const hasOverride = !!priceOverrides[bomId];

  document.getElementById('qprice-mat-name').textContent = materialName;
  document.getElementById('qprice-current').textContent  = fmt(originalPrice);

  // Taping block notice
  document.getElementById('qprice-taping-notice').style.display = isTaping ? '' : 'none';
  if (isTaping) {
    document.getElementById('qprice-taping-name').textContent = row.taping_block_name || 'Taping Block';
  }

  // Skin formula notice
  document.getElementById('qprice-skin-notice').style.display = isSkin ? '' : 'none';
  if (isSkin) {
    document.getElementById('qprice-skin-name').textContent = row.skin_formula_name || 'Skin Formula';
  }

  // Revert button — only show when skin/taping row already has an active override
  document.getElementById('qprice-revert-row').style.display = ((isSkin || isTaping) && hasOverride) ? '' : 'none';

  const inp = document.getElementById('qprice-input');
  inp.value = priceOverrides[bomId]?.newPrice ?? originalPrice;
  const reasonEl = document.getElementById('qprice-reason');
  reasonEl.value = priceOverrides[bomId]?.reason ?? '';
  reasonEl.classList.remove('input-error');
  document.getElementById('qprice-reason-hint').style.color = '';
  const modal = document.getElementById('modal-quote-price');
  modal.dataset.bomId         = bomId;
  modal.dataset.materialId    = materialId;
  modal.dataset.originalPrice = originalPrice;
  modal.dataset.isSkin        = isSkin ? '1' : '';
  modal.classList.remove('hidden');
  setTimeout(() => inp.select(), 80);
}

function revertToSkinPrice() {
  const modal = document.getElementById('modal-quote-price');
  const bomId = modal.dataset.bomId;
  delete priceOverrides[bomId];
  closeModal('modal-quote-price');
  saveOverridesToSession();
  toast('Reverted to skin formula price', 'success');
  if (bomData.length) runCalc();
}

function saveQuotePrice() {
  const modal        = document.getElementById('modal-quote-price');
  const bomId        = modal.dataset.bomId;
  const materialId   = modal.dataset.materialId;
  const originalPrice = parseFloat(modal.dataset.originalPrice);
  const newPrice      = parseFloat(document.getElementById('qprice-input').value);
  const reasonEl     = document.getElementById('qprice-reason');
  const reason       = (reasonEl.value || '').trim();
  const reasonHint   = document.getElementById('qprice-reason-hint');
  if (!bomId) { toast('BOM row not identified', 'warn'); return; }
  if (isNaN(newPrice) || newPrice < 0) { toast('Enter a valid price', 'warn'); return; }

  const isClearing = Math.abs(newPrice - originalPrice) < 0.001;
  if (!isClearing && reason.length < 5) {
    reasonEl.classList.add('input-error');
    reasonHint.style.color = 'var(--red)';
    reasonHint.textContent = 'Reason is required (minimum 5 characters).';
    reasonEl.focus();
    return;
  }

  if (isClearing) {
    delete priceOverrides[bomId];
  } else {
    priceOverrides[bomId] = { newPrice, originalPrice, materialId, reason };
  }
  closeModal('modal-quote-price');
  saveOverridesToSession();
  if (bomData.length) runCalc();
}

// Dismiss context menu on outside click / Escape
document.addEventListener('click', hideCtxMenu);
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideCtxMenu(); });

// Admin single-side mode: reset when clicking outside the summary panel
document.addEventListener('mousedown', e => {
  if (!_singleSideMode) return;
  const summaryPanel = document.querySelector('.calc-panel--summary');
  if (summaryPanel && !summaryPanel.contains(e.target)) {
    _singleSideMode = false;
    if (lastResult) { renderSummary(lastResult); renderBOMWithCosts(lastResult.items, bomData); }
  }
});

// Right-click delegation on #bom-area
document.addEventListener('DOMContentLoaded', () => {
  loadTipsPref();   // v1.51 — paint body[data-tips] before the first BOM render
  document.getElementById('bom-area').addEventListener('contextmenu', e => {
    const row = e.target.closest('[data-material-id]');
    if (!row) return;
    let bomId = row.dataset.bomId || '';
    // Fallback: resolve bom_id from materialId + section header text of the enclosing group.
    // Protects against stale cached result_json or older renders missing data-bom-id.
    if (!bomId) {
      const mid = row.dataset.materialId;
      // Post-calc row: sibling calc-grp-hdr preceding this row in the same tbody
      let sectionName = '';
      const gid = row.dataset.catGroup;
      if (gid) {
        const hdr = document.querySelector(`.calc-grp-hdr[data-cat-id="${gid}"]`);
        if (hdr) sectionName = (hdr.textContent || '').trim();
      }
      // Pre-calc row: ancestor .parts-group > .parts-group-title
      if (!sectionName) {
        const grp = row.closest('.parts-group');
        if (grp) sectionName = (grp.querySelector('.parts-group-title')?.textContent || '').trim();
      }
      const match = bomData.find(b =>
        String(b.material_id) === String(mid) &&
        sectionName.includes(String(b.bom_section || b.category || ''))
      );
      if (match) bomId = String(match.id);
    }
    showCtxMenu(e,
      row.dataset.materialId,
      row.dataset.materialName,
      parseFloat(row.dataset.unitPrice || row.dataset.price || 0),
      bomId,
      row.dataset.formula || ''
    );
  });

  // Enter key in quote-price modal
  document.getElementById('qprice-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') saveQuotePrice();
  });
  // RT13 — Enter in the quantity box applies it (the reason box takes Enter as a newline)
  document.getElementById('qqty-input')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') saveQuoteQty();
  });

  // Ctrl+Enter saves formula (Enter alone is a newline in the textarea)
  const _fei = document.getElementById('formula-edit-input');
  _fei.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveFormulaEdit();
  });
  // Live-update resolved Body Variables as the user types
  _fei.addEventListener('input', _updateResolvedFormulaVars);
});

function scheduleCalc() {
  clearTimeout(calcTimer);
  // RT8 — nothing may be queued while a saved quote is being opened: the queued calculation used to fire 700 ms
  // later, after the balance check, and put today's figures under a banner that said "saved".
  if (_calcSuspended) return;
  // v1.47 — a REPAIRS costing has no bomData, so the length gate would swallow
  // every margin / ratio / discount change on the repair surface.
  calcTimer = setTimeout(() => { if (repairMode || bomData.length) runCalc(); }, 700);
}

function triggerLiveRecalc() {
  // v1.47 — a REPAIRS costing has no bomData, so this gate would otherwise
  // swallow every margin / ratio / discount change on the repair surface.
  // (#140 dropped this function's updateGeo option along with the surface-area
  // displays; only the repair guard is added on top.)
  if (!repairMode && !bomData.length) return;
  scheduleCalc();
}

function bindLiveCalcControl(id, options = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  const events = options.events || ['input', 'change'];
  events.forEach(eventName => {
    el.addEventListener(eventName, () => triggerLiveRecalc());
  });
}

// ── v1.55 — Enter walks to the next parameter, the way it walks a column in Excel ──
// Michael (16 Sep): typing a parameter and pressing Enter should commit the value and
// jump to the next box. Before this, Enter did nothing at all here (no <form> wraps
// these controls, so there was never an implicit submit to suppress).
//
// The chain is the BODY tab's parameter block in screen order. Its first entry is the
// body-type select; Enter WRAPS to the first typed parameter instead, because landing
// back on that select and pressing Enter again would walk the body list.
const ENTER_CHAIN = ['trailer-select', 'f-length', 'f-width', 'f-height', 'f-margin', 'f-ratio'];

/** The chain as it stands right now: hidden and disabled boxes drop out, so a REPAIRS
 *  costing (dimensions hidden) walks Margin -> Ratio -> Margin, and a collapsed
 *  parameter panel is never focused. */
function _enterChainFields() {
  return ENTER_CHAIN
    .map(id => document.getElementById(id))
    .filter(el => el && !el.disabled && el.offsetParent !== null);
}

/** Price the costing NOW rather than on the 700 ms typing debounce — Enter means
 *  "I'm done with this value", so the money moves with the jump. Same guard and same
 *  entry point the debounce uses, so a repair (no bomData) still recalculates. */
function _recalcNow() {
  clearTimeout(calcTimer);
  if (_calcSuspended) return;   // RT8 — see scheduleCalc
  if (repairMode || bomData.length) runCalc();
}

function _focusNextParameter(el) {
  const fields = _enterChainFields();
  const i = fields.indexOf(el);
  if (i === -1) return;
  // Past the end: back to the first TYPED parameter (never the body-type select).
  const next = fields[i + 1] || fields.find(f => f.id !== 'trailer-select') || fields[0];
  if (!next || next === el) return;
  next.focus();
  if (typeof next.select === 'function') next.select();   // typing replaces, as in Excel
}

function bindEnterAdvance() {
  ENTER_CHAIN.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('keydown', e => {
      // Plain Enter only. A modifier is somebody reaching for another shortcut, and
      // isComposing is an IME still mid-word.
      if (e.key !== 'Enter' || e.isComposing) return;
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      // On a <select>, the browser handles Enter itself while the dropdown is open and
      // never sends it here, so this only ever runs on a closed one.
      e.preventDefault();
      _recalcNow();
      _focusNextParameter(el);
    });
  });
}

async function loadCustomers() {
  try {
    allCustomers = await api('GET', '/api/customers');
    renderCustomerList(allCustomers.filter(c => c.is_active));
    return allCustomers;
  } catch(e) { /* non-fatal */ }
  return [];
}

function filterCustomers() {
  const q = document.getElementById('cust-search').value.toLowerCase();
  const filtered = allCustomers.filter(c => c.is_active &&
    (c.name.toLowerCase().includes(q) || c.bp_code.toLowerCase().includes(q)));
  renderCustomerList(filtered);
}

function renderCustomerList(custs) {
  const sel = document.getElementById('cust-select');
  const prev = sel.value;
  sel.innerHTML = '<option value="">— No customer —</option>' +
    custs.map(c => `<option value="${c.id}">${escHtml(c.name)}${c.bp_code ? ' ['+escHtml(c.bp_code)+']' : ''}</option>`).join('');
  if (prev && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
}

function setCustomer(customerId, contactId = null, endUserId = null) {
  // Programmatic selection does NOT fire the select's change event, so every caller
  // (edit reopen, copy-from, session restore) gets the Attention picker refreshed here;
  // contactId pre-selects a saved contact instead of the primary-contact default, and
  // endUserId does the same for the End user picker (WO v1.47 lane B).
  const sel = document.getElementById('cust-select');
  if (!customerId) {
    sel.value = '';
    void loadContactsForCustomer(null);
    void loadEndUsersForCustomer(null);
    return;
  }
  const target = String(customerId);
  if (sel.querySelector(`option[value="${target}"]`)) sel.value = target;
  void loadContactsForCustomer(sel.value || null, contactId);
  void loadEndUsersForCustomer(sel.value || null, endUserId);
}

// ── Attention: customer-contact picker (customer-contacts WO) ────────────────
// The quote's for-attention-of person. Contacts load per selected customer;
// the primary contact (or a sole contact) auto-selects; "+" quick-adds inline
// so Nadie never leaves the quote to set up a contact.
let allContacts = [];            // active contacts of the currently selected customer
let _contactsForCustomer = null; // which customer the in-flight/loaded list belongs to

async function onCustomerChanged() {
  const custId = document.getElementById('cust-select').value || null;
  await Promise.all([loadContactsForCustomer(custId), loadEndUsersForCustomer(custId)]);
}

async function loadContactsForCustomer(custId, presetContactId = null) {
  const sel    = document.getElementById('contact-select');
  const addBtn = document.getElementById('contact-add-btn');
  const empty  = document.getElementById('contact-empty');
  if (!sel) return;                                  // page variant without the picker
  toggleContactAdd(false);
  allContacts = [];
  _contactsForCustomer = custId;
  if (!custId) {
    sel.innerHTML = '<option value="">— Select a customer first —</option>';
    sel.disabled = true;
    if (addBtn) addBtn.disabled = true;
    if (empty) empty.style.display = 'none';
    return;
  }
  sel.disabled = true;
  sel.innerHTML = '<option value="">Loading…</option>';
  if (addBtn) addBtn.disabled = false;
  let contacts = [];
  try {
    contacts = await api('GET', `/api/customers/${custId}/contacts`);
  } catch(e) { /* non-fatal — render the empty state */ }
  if (_contactsForCustomer !== custId) return;       // stale response — a newer selection won
  allContacts = Array.isArray(contacts) ? contacts : [];
  renderContactList(presetContactId);
}

function renderContactList(presetContactId = null) {
  const sel   = document.getElementById('contact-select');
  const empty = document.getElementById('contact-empty');
  if (!allContacts.length) {
    sel.innerHTML = '<option value="">— No contacts —</option>';
    sel.disabled = true;
    if (empty) empty.style.display = '';
    return;
  }
  if (empty) empty.style.display = 'none';
  sel.disabled = false;
  sel.innerHTML = '<option value="">— No contact —</option>' + allContacts.map(c => {
    const bits = [c.name || '(unnamed)'];
    if (c.role) bits.push(c.role);
    const label = bits.join(' — ') + (c.is_primary ? ' ● primary' : '');
    return `<option value="${c.id}">${escHtml(label)}</option>`;
  }).join('');
  // Default: explicit preset (edit/copy/session restore) → primary → sole contact → none.
  let target = '';
  if (presetContactId && allContacts.some(c => String(c.id) === String(presetContactId))) {
    target = String(presetContactId);
  } else {
    const primary = allContacts.find(c => c.is_primary);
    if (primary) target = String(primary.id);
    else if (allContacts.length === 1) target = String(allContacts[0].id);
  }
  sel.value = target;
}

function toggleContactAdd(show) {
  const form = document.getElementById('contact-add-form');
  if (!form) return;
  form.style.display = show ? '' : 'none';
  const err = document.getElementById('contact-add-err');
  if (err) { err.style.display = 'none'; err.textContent = ''; }
  if (show) {
    ['contact-new-name', 'contact-new-role', 'contact-new-email', 'contact-new-tel']
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    document.getElementById('contact-new-name')?.focus();
  }
}

async function submitContactAdd() {
  const custId = document.getElementById('cust-select').value || null;
  const err = document.getElementById('contact-add-err');
  const showErr = msg => { if (err) { err.textContent = msg; err.style.display = ''; } };
  if (!custId) { showErr('Select a customer first.'); return; }
  const name = document.getElementById('contact-new-name').value.trim();
  if (!name) { showErr('Contact name is required.'); return; }
  const spin = document.getElementById('contact-add-spin');
  if (spin) spin.style.display = '';
  try {
    const created = await api('POST', `/api/customers/${custId}/contacts`, {
      name,
      role:       document.getElementById('contact-new-role').value.trim(),
      email:      document.getElementById('contact-new-email').value.trim(),
      telephone:  document.getElementById('contact-new-tel').value.trim(),
      is_primary: !allContacts.length,   // a customer's first contact becomes the default
    });
    toggleContactAdd(false);
    await loadContactsForCustomer(custId, created.id);
    toast(`Contact ${created.name} added`, 'success');
  } catch(e) {
    showErr('Could not save contact: ' + e.message);
  } finally {
    if (spin) spin.style.display = 'none';
  }
}

// ── End user: the customer's customer (WO v1.47 lane B) ─────────────────────
// ICB's customer is often a reseller or middleman — the body is actually FOR someone
// else. Optional throughout: pick nothing and the quote behaves exactly as before.
// Byte-parallel to the Attention picker above (load per customer, stale-response
// guard, inline "+" quick-add), with ONE deliberate difference: nothing auto-selects.
// An end user is a real commercial claim about who the body is for — defaulting to
// the primary would silently put a company name on a quote that Nadie never chose.
let allEndUsers = [];             // active end users of the currently selected customer
let _endUsersForCustomer = null;  // which customer the in-flight/loaded list belongs to

async function loadEndUsersForCustomer(custId, presetEndUserId = null) {
  const block  = document.getElementById('end-user-block');
  const sel    = document.getElementById('end-user-select');
  const addBtn = document.getElementById('end-user-add-btn');
  const empty  = document.getElementById('end-user-empty');
  if (!sel) return;                                  // page variant without the picker
  toggleEndUserAdd(false);
  allEndUsers = [];
  _endUsersForCustomer = custId;
  if (!custId) {
    // No customer → the whole block is hidden (there is nothing it could list).
    if (block) block.style.display = 'none';
    sel.innerHTML = '<option value="">— Select a customer first —</option>';
    sel.disabled = true;
    if (addBtn) addBtn.disabled = true;
    if (empty) empty.style.display = 'none';
    return;
  }
  if (block) block.style.display = '';
  sel.disabled = true;
  sel.innerHTML = '<option value="">Loading…</option>';
  if (addBtn) addBtn.disabled = false;
  let endUsers = [];
  try {
    endUsers = await api('GET', `/api/customers/${custId}/end-users`);
  } catch(e) { /* non-fatal — render the empty state */ }
  if (_endUsersForCustomer !== custId) return;       // stale response — a newer selection won
  allEndUsers = Array.isArray(endUsers) ? endUsers : [];
  renderEndUserList(presetEndUserId);
}

function renderEndUserList(presetEndUserId = null) {
  const sel   = document.getElementById('end-user-select');
  const empty = document.getElementById('end-user-empty');
  if (!allEndUsers.length) {
    // Customer on file with no end users: the picker is empty but the "+ Add now"
    // affordance stays reachable (same as the Attention empty state).
    sel.innerHTML = '<option value="">— No end users —</option>';
    sel.disabled = true;
    if (empty) empty.style.display = '';
    return;
  }
  if (empty) empty.style.display = 'none';
  sel.disabled = false;
  sel.innerHTML = '<option value="">— No end user —</option>' + allEndUsers.map(e => {
    const bits = [e.company_name || '(unnamed)'];
    if (e.contact_name) bits.push(e.contact_name);
    const label = bits.join(' — ') + (e.is_primary ? ' ● primary' : '');
    return `<option value="${e.id}">${escHtml(label)}</option>`;
  }).join('');
  // Only an EXPLICIT preset (edit / copy / session restore) re-selects — see the
  // no-auto-select note above.
  sel.value = (presetEndUserId && allEndUsers.some(e => String(e.id) === String(presetEndUserId)))
    ? String(presetEndUserId) : '';
}

function toggleEndUserAdd(show) {
  const form = document.getElementById('end-user-add-form');
  if (!form) return;
  form.style.display = show ? '' : 'none';
  const err = document.getElementById('end-user-add-err');
  if (err) { err.style.display = 'none'; err.textContent = ''; }
  if (show) {
    ['end-user-new-company', 'end-user-new-name', 'end-user-new-role',
     'end-user-new-email', 'end-user-new-tel']
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    document.getElementById('end-user-new-company')?.focus();
  }
}

async function submitEndUserAdd() {
  const custId = document.getElementById('cust-select').value || null;
  const err = document.getElementById('end-user-add-err');
  const showErr = msg => { if (err) { err.textContent = msg; err.style.display = ''; } };
  if (!custId) { showErr('Select a customer first.'); return; }
  const company = document.getElementById('end-user-new-company').value.trim();
  if (!company) { showErr('End-user company name is required.'); return; }
  const spin = document.getElementById('end-user-add-spin');
  if (spin) spin.style.display = '';
  try {
    const created = await api('POST', `/api/customers/${custId}/end-users`, {
      company_name:      company,
      contact_name:      document.getElementById('end-user-new-name').value.trim(),
      contact_role:      document.getElementById('end-user-new-role').value.trim(),
      contact_email:     document.getElementById('end-user-new-email').value.trim(),
      contact_telephone: document.getElementById('end-user-new-tel').value.trim(),
      is_primary: !allEndUsers.length,   // a customer's first end user becomes the default
    });
    toggleEndUserAdd(false);
    // The one just added IS the intended pick — pass it as the preset.
    await loadEndUsersForCustomer(custId, created.id);
    toast(`End user ${created.company_name} added`, 'success');
  } catch(e) {
    showErr('Could not save end user: ' + e.message);
  } finally {
    if (spin) spin.style.display = 'none';
  }
}

/** The end user currently picked, or null — the preview payload's source (the approved
 *  export reads the DB snapshot instead, so the two agree by construction). */
function _selectedEndUser() {
  const id = document.getElementById('end-user-select')?.value;
  if (!id) return null;
  return allEndUsers.find(e => String(e.id) === String(id)) || null;
}

// ── v1.52 — "Capture for": an admin saves a costing ON BEHALF OF another user ──
// The costing is still SAVED by whoever is logged in (calculations.user_id, never
// rewritten); it is CREDITED to the person picked here (sales_rep_user_id). The
// block is only rendered for holders of costings.capture_for_user and the server
// re-checks that key on every save, so nothing here is the control. Default = you,
// which stores exactly what a save from a page without this block stores.
//
// captureForUserId is the source of truth, not the <select>: the user list loads
// asynchronously and an edit can hydrate before it arrives, so the value has to
// round-trip even when the list is late or never comes.
let captureForUsers = [];
let captureForUserId = (typeof CURRENT_USER_ID !== 'undefined') ? CURRENT_USER_ID : null;
const _captureForNames = {};   // id → username, from the list and from edit payloads

function _canCaptureFor() {
  return typeof canCaptureForUser !== 'undefined' && !!canCaptureForUser
      && !!document.getElementById('capture-for-select');
}

function _currentUserId() {
  return (typeof CURRENT_USER_ID !== 'undefined') ? CURRENT_USER_ID : null;
}

/** The picker's label. The follow-on business-partner lane widens the picker HERE
 *  (and in CAPTURE_FOR_USER_FIELDS server-side) — nothing else needs to change. */
function _captureForLabel(u) {
  return u.role ? `${u.username} (${u.role})` : u.username;
}

function _captureForUsername(id) {
  if (id == null) return null;
  if (_captureForNames[id]) return _captureForNames[id];
  if (+id === +_currentUserId() && typeof CURRENT_USER_NAME !== 'undefined') return CURRENT_USER_NAME;
  return null;
}

async function loadCaptureForUsers() {
  if (!_canCaptureFor()) return;
  try {
    captureForUsers = await api('GET', '/api/capture-for/users');
    captureForUsers.forEach(u => { _captureForNames[u.id] = u.username; });
  } catch (e) {
    captureForUsers = [];
    const note = document.getElementById('capture-for-note');
    if (note) {
      note.textContent = 'Could not load the user list — this costing stays credited as shown.';
      note.style.display = '';
    }
  }
  renderCaptureForOptions();
}

function renderCaptureForOptions() {
  const sel = document.getElementById('capture-for-select');
  if (!sel) return;
  const me = _currentUserId();
  const rows = captureForUsers.slice();
  // Never let the <select> quietly show somebody else: a chosen id that is not in
  // the list (list failed, user since removed) still gets an option of its own.
  if (captureForUserId != null && !rows.some(u => +u.id === +captureForUserId)) {
    rows.unshift({ id: captureForUserId, role: '',
                   username: _captureForUsername(captureForUserId) || `User #${captureForUserId}` });
  }
  sel.innerHTML = rows.map(u =>
    `<option value="${u.id}">${escHtml(_captureForLabel(u))}${+u.id === +me ? ' — you' : ''}</option>`
  ).join('');
  sel.value = captureForUserId != null ? String(captureForUserId) : '';
  _renderCaptureForNote();
}

function _renderCaptureForNote() {
  const note = document.getElementById('capture-for-note');
  if (!note) return;
  if (captureForUserId == null || +captureForUserId === +_currentUserId()) {
    if (captureForUsers.length) { note.style.display = 'none'; note.textContent = ''; }
    return;
  }
  note.textContent = `Credited to ${_captureForUsername(captureForUserId) || 'the selected user'}`
                   + ' — you stay the creator.';
  note.style.display = '';
}

/** Programmatic set: edit hydration and the permanent-price return trip. Never
 *  touches the repair surface's contact name — a reopened costing keeps what it was
 *  saved with. */
function setCaptureFor(userId, username) {
  captureForUserId = (userId != null && userId !== '') ? +userId : _currentUserId();
  if (username && captureForUserId != null) _captureForNames[captureForUserId] = username;
  renderCaptureForOptions();
}

/** The user picked someone. The repair surface's "Your contact (ICB)" NAME prefill
 *  follows the pick — the rep, else the logged-in user (v1.47 D8) — but only while the
 *  field is empty or still shows the previous prefill: a typed name is never replaced. */
function onCaptureForChange() {
  const sel = document.getElementById('capture-for-select');
  const prevName = _captureForUsername(captureForUserId);
  captureForUserId = (sel && sel.value) ? +sel.value : _currentUserId();
  const contact = document.getElementById('f-repair-contact');
  if (contact && (!contact.value || contact.value === prevName)) {
    contact.value = _defaultRepairContactName();
    onRepairMetaInput();
  }
  _renderCaptureForNote();
}

/** The name "Your contact (ICB)" is prefilled with: the captured-for user, else you. */
function _defaultRepairContactName() {
  return _captureForUsername(captureForUserId)
      || ((typeof CURRENT_USER_NAME !== 'undefined') ? (CURRENT_USER_NAME || '') : '');
}

/** The /api/approve field — ABSENT on a page without the control, which is how the
 *  server knows to leave an edited costing's attribution exactly as it is. */
function _captureForPayload() {
  return _canCaptureFor() ? { sales_rep_user_id: captureForUserId } : {};
}

/** Saved once, stays saved (v1.49 rule 2): changing who a SAVED costing is for is the
 *  costing page's re-assign, not a second save from here. */
function _setCaptureForLocked(locked) {
  const sel = document.getElementById('capture-for-select');
  if (!sel) return;
  sel.disabled = !!locked;
  sel.title = locked ? 'Saved. Change who it is for from the costing page while it is pending.' : '';
}

function applyCalculationInputs(payload) {
  // v1.47 — restore the costing's FREE-HAND OPTIONAL EXTRAS. The GET has
  // returned them since the feature shipped, but nothing read them, so
  // reopening a costing quietly dropped every manual line and the total fell by
  // their value with no error and no explanation. Restored before the recalc so
  // the reopened quote balances with the saved one.
  freeHandLines = _restoreLines(payload.free_hand_lines);
  const dims = payload.dimensions || {};
  document.getElementById('f-length').value = dims.length ?? document.getElementById('f-length').value;
  // v1.44 R6 — keep the banner's "({length} m)" in sync on edit-replay
  // (programmatic .value writes fire no input event).
  const _tt = document.getElementById('topbar-title');
  if (_tt && _tt.dataset.bodyName) queueMicrotask(() => updateTopbarTitle(_tt.dataset.bodyName));
  document.getElementById('f-width').value = dims.width ?? document.getElementById('f-width').value;
  document.getElementById('f-height').value = dims.height ?? document.getElementById('f-height').value;
  document.getElementById('f-floor-thick').value = dims.floor_thickness ?? document.getElementById('f-floor-thick').value;
  document.getElementById('f-panel-thick').value = dims.panel_thickness ?? document.getElementById('f-panel-thick').value;
  document.getElementById('f-insul-thick').value = dims.insulation_thickness ?? document.getElementById('f-insul-thick').value;
  document.getElementById('f-axles').value = dims.num_axles ?? document.getElementById('f-axles').value;
  document.getElementById('f-doors').value = dims.num_doors ?? document.getElementById('f-doors').value;
  document.getElementById('f-margin').value = payload.profit_margin ?? 0;
  setCustomer(payload.customer_id, payload.contact_id ?? null, payload.end_user_id ?? null);
  // v1.51 — restore the PU foam grade this quote was priced at. Runs for BOTH
  // hydrate paths (edit and recall-a-validated-reference) because both funnel
  // through here. A record saved before this lane has no key and reads as 32D,
  // which is what it was priced at. RT2 R6: a saved costing keeps its OWN grade,
  // whatever its body's default is now.
  insulationFoam = normaliseInsFoam(payload.insulation_foam);
  // Restore body-option selections from saved calculation
  if (payload.body_option_selections && typeof payload.body_option_selections === 'object') {
    Object.assign(bodyOptionSelections, payload.body_option_selections);
    renderBodyOptions(bomData);
    refreshBomDisplay();
  } else {
    renderInsulationFoam(bomData);
  }
}

// ── v1.47 — reopening a REPAIR, and restoring free-hand lines ───────────────
// A REPAIRS costing has NO trailer type by design (it is a mode, not a body),
// so both edit and copy used to throw "Stored calculation has no trailer type"
// the moment one was opened. The GET already returns everything needed to
// rebuild the surface — repair_mode, repair_type, repair_scope, repair_lines
// and the document header fields — it was simply never read.
function _isSavedRepair(payload) {
  return !!(payload && (payload.repair_mode
                        || (payload.is_repair && !payload.trailer_type_id)));
}

// The saved snapshot uses the same field names as the client's own line shape,
// so this is a copy with defensive defaults rather than a translation.
function _restoreLines(saved) {
  return (saved || []).map(function (l, i) {
    return {
      kind: l.kind === 'stock' ? 'stock' : 'free_hand',
      key: l.key || ('fh-restored-' + i),
      description: l.description || '',
      qty: l.qty,
      unit: l.unit || 'each',
      unit_price: l.unit_price,
      line_total: l.line_total,
      total_only: !!l.total_only,
      notes: l.notes || null,
      material_id: l.material_id != null ? +l.material_id : null,
      bom_section_id: l.bom_section_id != null ? +l.bom_section_id : null,
      category: l.category || null,
      origin: l.origin || null,   // v1.50 P3 — the body-category / template chip
      excluded: !!l.excluded,
    };
  });
}

// Rebuild the repair surface from a saved costing. `forEdit` keeps the record
// identity so Save can overwrite it; a copy starts clean.
async function _openSavedRepair(payload, recordId, forEdit) {
  // RT8 — a saved repair opens as the saved repair (see editCalculation): no calculation while it is restored
  _calcSuspended = true;
  clearTimeout(calcTimer);
  frozen = null; repricedFrom = null; _frozenReadOnly = false; _frozenReadOnlyMeta = null; _lastReprice = null;
  const sel = document.getElementById('trailer-select');
  if (sel) sel.value = 'repair';
  enterRepairMode();
  const set = function (id, v) {
    const el = document.getElementById(id);
    if (el) el.value = v == null ? '' : v;
  };
  set('f-repair-type', payload.repair_type);
  set('f-repair-scope', payload.repair_scope);
  // The quotation-document header fields (D8).
  set('f-repair-vehicle', payload.vehicle_registration);
  // v1.51 — the CAPTION printed above that value. Blank in the payload means
  // the quote never changed it, so the field shows the default rather than
  // going empty: an empty caption box reads as a field that lost its value.
  set('f-repair-vehicle-label', payload.vehicle_reference_label || 'Veh reg nr:');
  set('f-repair-delivery', payload.delivery_address);
  set('f-repair-contact', payload.icb_contact_name);
  set('f-repair-contact-tel', payload.icb_contact_phone);
  if (payload.payment_terms) set('f-repair-terms', payload.payment_terms);
  // v1.50 — Edit shows the record's own R-number; a DUPLICATE is a new costing
  // and must NOT inherit the source's (it gets its own on save). A legacy
  // repair with none shows the issued-on-save placeholder, which is exactly
  // what its next save will do.
  _setRepairDocNumber(forEdit ? (payload.repair_document_number || null) : null);
  // v1.50 P3 — the "vehicle being repaired" block rides input_state and comes
  // back on edit/duplicate, so "+ From body category" is ready to use again.
  _setRepairVehicleInputs(payload.repair_vehicle || null);
  // v1.51 — the print mode this quote was last downloaded in, so the chooser
  // opens on the document that was actually sent. Only on EDIT: a duplicate is
  // a new quote and starts on the default like any other.
  _lastRepairQuoteMode = forEdit ? (payload.repair_quote_print_mode || null) : null;
  set('f-margin', payload.profit_margin ?? 0);
  restoreEditRatio(payload.ratio_value, (payload.ui_snapshot || {}).ratio);
  setCustomer(payload.customer_id, payload.contact_id ?? null, payload.end_user_id ?? null);

  repairLines = _restoreLines(payload.repair_lines);
  if (forEdit) {
    editingRecordId    = recordId;
    editingQuoteNumber = payload.quote_number || null;
    editingVersion     = payload.version || 1;
    editingChain       = _chainOf(payload);   // RT10
    // v1.52 — the repair's rep, re-selected exactly as the body edit path does.
    setCaptureFor(payload.sales_rep_user_id, payload.sales_rep_username);
    // Kept so the surface can offer the repair QUOTATION (its document number
    // was issued at save time) and "View full results". It does NOT mean the
    // user just saved — see justSavedHere, and _resetSavedOnce below.
    lastRecordId       = recordId;
  } else {
    editingRecordId = null;
    lastRecordId    = null;
  }
  // v1.49 — NEITHER path is a just-saved screen: Edit is an explicit request to
  // change this repair, Duplicate is a new costing built from it. Both get their
  // lines and their save button back. This is also the one repair path that
  // previously skipped the reset entirely, so Duplicate-from-a-repair kept the
  // button reading "Saved" from the costing before it.
  _resetSavedOnce();
  onRepairMetaInput();
  renderRepairSurface();
  const saved = payload.saved_result || null;
  if (forEdit && saved && Array.isArray(saved.items)) {
    // RT8 — the saved repair, to the cent; its stock lines keep the prices they were quoted at. Recalculations
    // replay through the server with frozen_record_id. A record without its lines opens read-only.
    const meta = { recordId: +recordId, saved, savedAt: payload.saved_at || null, quoteNumber: payload.quote_number || null,
                   version: payload.version || 1, library: 'none', repair: true, snap: {}, dims: {},
                   reason: payload.frozen_reason || null };
    if (payload.frozen_capable) frozen = meta;
    else { _frozenReadOnly = true; _frozenReadOnlyMeta = meta; }
    lastCalcPayload = _buildRepairPayload();
    if (frozen) lastCalcPayload.frozen_record_id = frozen.recordId;
    lastResult = saved;
    lastResultPayload = lastCalcPayload;
    renderSummary(saved);
    renderRepairSurface();
    const included = repairLines.filter(function (l) { return !l.excluded; });
    _setDisabled('approve-btn', !(frozen && _repairMetaValid() && included.length));
    showEditBanner(payload);
    _renderFrozenLine(null, meta.reason);
    _calcSuspended = false;
    clearTimeout(calcTimer);
    _frozenDriftCheck();
    return;
  }
  _calcSuspended = false;
  await runRepairCalc();
}

async function prefillCalculation(recordId) {
  const doneLoading = showLoadingOverlay(`Loading calculation #${recordId}...`);
  try {
    const payload = await api('GET', `/api/calculations/${recordId}`);
    // A repair has no trailer type by design — rebuild its surface instead.
    if (_isSavedRepair(payload)) {
      clearOverrideSession();
      await _openSavedRepair(payload, recordId, false);
      return;
    }
    if (!payload.trailer_type_id) throw new Error('Stored calculation has no trailer type');

    clearOverrideSession();  // copied quote always starts with clean prices
    document.getElementById('trailer-select').value = payload.trailer_type_id;
    _resetQuoteVars(payload.trailer_type_id);   // RT2 — never inherit another quote's thicknesses
    await loadBOM({ preserveInputs: true });
    applyCalculationInputs(payload);
    _overlayCopyOptions(payload);   // RT8 — the source's option choices laid over today's defaults
    // WO v4.30 — a copy keeps the SOURCE ratio (applyCalculationInputs doesn't set it); reuse the
    // edit-ratio restorer so copy matches edit and never falls through to the 55% new-costing default.
    restoreEditRatio(payload.ratio_value, (payload.ui_snapshot || {}).ratio);
    lastRecordId = null;
    _resetSavedOnce();   // v1.49 rule 2 - a fresh costing may be saved
    // v1.46 — Calculator 1's Print / Full Report buttons were removed; Calculator 2
    // still has them and shares this file, so these stay but must tolerate absence.
    _setDisabled('print-btn', true);
    _setDisabled('view-btn', true);
    await runCalc();
    toast(`Prefilled from calculation #${recordId}`, 'info');
  } catch (e) {
    toast('Failed to load saved calculation: ' + e.message, 'error');
  } finally {
    doneLoading();
  }
}

// RT8 — a COPY (?from=, or the non-pending "opening a copy") carries the source's option choices laid OVER
// today's defaults (the overlay rule): the choices the source made are kept, an option group created since gets
// its template default, and the pin stops the next render from re-seeding. Copies price at today's rates, as
// before (ratified default 8).
function _overlayCopyOptions(payload) {
  const tid = +(payload.trailer_type_id || 0);
  const snap = payload.ui_snapshot || {};
  const src = Object.keys(snap).length ? snap : { body_option_selections: payload.body_option_selections };
  if (!tid) return;
  _draftFlagStateTrailer = tid;
  _applyOptionState(_overlaySnapshot(_captureOptionState(), src));
  try { renderBodyOptions(bomData); } catch (_) {}
  refreshBomDisplay();
}

// Rebuild the in-memory priceOverrides map from a saved record's overrides.
// The saved record stores { bomId: newPrice } + reasons; the original price and
// material id are looked up from the freshly loaded bomData so the override
// pills, struck-through originals and revert-detection all behave normally.
function rebuildOverridesFromSaved(overrides, reasons) {
  priceOverrides = {};
  if (!overrides || typeof overrides !== 'object') return 0;
  let n = 0;
  Object.entries(overrides).forEach(([bid, price]) => {
    const key = String(bid);
    const row = bomData.find(r => String(r.id) === key);
    priceOverrides[key] = {
      newPrice:      +price,
      originalPrice: row ? +(row.price ?? price) : +price,
      materialId:    row ? row.material_id : null,
      reason:        (reasons && reasons[bid]) || '',
    };
    n++;
  });
  return n;
}

// Open a saved PENDING costing for real editing (prices, dimensions, options),
// remembering the source record so Save can overwrite it or branch a revision.
// Anything other than 'pending' falls back to the safe copy-into-new-quote flow.
async function editCalculation(recordId) {
  const doneLoading = showLoadingOverlay(`Loading costing #${recordId} for editing…`);
  try {
    const payload = await api('GET', `/api/calculations/${recordId}`);
    // A repair has no trailer type by design — rebuild its surface instead. A
    // non-pending repair still opens; the save path is what refuses to
    // overwrite it, exactly as for a body costing.
    if (_isSavedRepair(payload)) {
      const _st = payload.status || 'pending';
      if (_st !== 'pending') {
        toast(`Only pending costings can be edited — “${payload.quote_number || ('#'+recordId)}” is ${_st}. Opening a copy instead.`, 'warn');
      }
      clearOverrideSession();
      await _openSavedRepair(payload, recordId, _st === 'pending');
      return;
    }
    if (!payload.trailer_type_id) throw new Error('Stored calculation has no trailer type');

    // v1.44 F2 — an Inactive body type is hidden from the dropdown (NEW costings
    // only). Reopening a costing that references one must still work: fetch the
    // single trailer (served even when inactive) and add it to the dropdown +
    // defaults map for THIS session, labelled "(inactive)". Covers both the
    // pending-edit path and the non-pending copy fallback below.
    const _selEl = document.getElementById('trailer-select');
    if (_selEl && ![..._selEl.options].some(o => String(o.value) === String(payload.trailer_type_id))) {
      try {
        const tRow = await api('GET', `/api/trailers/${payload.trailer_type_id}`);
        const label = tRow.is_active ? tRow.name : `${tRow.name} (inactive)`;
        if (window.BodyFamily) {
          BodyFamily.addOption(_selEl, tRow, label);   // RT3 — inside its own family's optgroup
        } else {
          const opt = document.createElement('option');
          opt.value = String(tRow.id);
          opt.textContent = label;
          _selEl.appendChild(opt);
        }
        trailerDefaults[tRow.id] = tRow;
      } catch (_) { /* option stays missing — unchanged failure surface */ }
    }

    const status = payload.status || 'pending';
    if (status !== 'pending') {
      // Not editable — degrade gracefully to a copy so the user still gets a
      // usable starting point rather than an error.
      toast(`Only pending costings can be edited — “${payload.quote_number || ('#'+recordId)}” is ${status}. Opening a copy instead.`, 'warn');
      clearOverrideSession();
      document.getElementById('trailer-select').value = payload.trailer_type_id;
      _resetQuoteVars(payload.trailer_type_id);   // RT2 — never inherit another quote's thicknesses
      await loadBOM({ preserveInputs: true });
      applyCalculationInputs(payload);
      _overlayCopyOptions(payload);   // RT8 — the source's option choices laid over today's defaults
      lastRecordId = null;
      _resetSavedOnce();   // v1.49 rule 2 - a fresh costing may be saved
      await runCalc();
      return;
    }

    const snap  = payload.ui_snapshot || {};
    const saved = payload.saved_result || null;
    const tid   = +payload.trailer_type_id;

    // RT8 — a saved quote opens as the saved quote. No calculation may start while it is being restored, and
    // whatever the load queues is cancelled: the 700 ms auto-calc used to land after the balance check and put
    // today's figures under a banner that said "saved" (RT8_RETURN_1 §4, 20 of 20 opens).
    _calcSuspended = true;
    clearTimeout(calcTimer);
    frozen = null; repricedFrom = null; _frozenReadOnly = false; _frozenReadOnlyMeta = null;
    _overlayPicks = {};
    _lastReprice = null;

    clearOverrideSession();
    document.getElementById('trailer-select').value = payload.trailer_type_id;

    // 1) Pre-seed per-trailer localStorage + in-memory selection stores BEFORE
    //    loadBOM so preserveInputs:true keeps the quote's selections instead of
    //    seeding the trailer's current configurator defaults.
    try {
      const bos = snap.body_option_selections || payload.body_option_selections;
      if (bos) localStorage.setItem(`body_opt_sel_${tid}`, JSON.stringify(bos));
      if (snap.drd_srd) localStorage.setItem(`drd_srd_${tid}`, JSON.stringify(snap.drd_srd));
    } catch (_) {}
    if (window.OptionalSections) {
      window.OptionalSections.saveEnabled(tid,
        new Set((snap.optional_sections_enabled || payload.optional_sections_enabled || []).map(Number).filter(Number.isFinite)));
      window.OptionalSections.saveRowExcl(tid, 'c1',
        new Set((snap.optional_row_excl || payload.user_excluded_bom_ids || []).map(Number).filter(Number.isFinite)));
    }
    bodyOptionSelections = { ...(snap.body_option_selections || payload.body_option_selections || {}) };
    drdSrdEnabled        = { ...(snap.drd_srd || {}) };
    // RT2 — the reopened costing's thicknesses come from its own saved
    // body_variables (the edit pins below), never from another quote's overlay.
    _resetQuoteVars(tid);

    await loadBOM({ preserveInputs: true });
    applyCalculationInputs(payload);             // dims, margin, customer, body options
    // RT8 — today's option state as loadBOM seeded it (a group created after the save carries its template
    // default), captured BEFORE the saved snapshot replaces it below: the re-price lays the snapshot OVER this.
    _todayOptionState = _captureOptionState();

    // 2) Hard-restore ALL configurator draft stores AFTER loadBOM's one-time
    //    seed, and pin the trailer so runCalc's payload build uses these exact
    //    values — these drive excluded_categories + flag_overrides server-side.
    _draftFlagStateTrailer = tid;
    if (snap.draft_flag_state)       draftFlagState          = { ...snap.draft_flag_state };
    if (snap.draft_flag_vars)        draftFlagVars           = { ...snap.draft_flag_vars };   // v1.53 name-only thicknesses
    else if (payload.flag_overrides) Object.assign(draftFlagState, payload.flag_overrides);
    if (snap.draft_category_radio)   draftCategoryRadioState = { ...snap.draft_category_radio };
    if (snap.draft_masterless_cat)   draftMasterlessCatState = { ...snap.draft_masterless_cat };
    if (snap.draft_folder)           draftFolderState        = { ...snap.draft_folder };
    if (snap.body_option_selections) bodyOptionSelections    = { ...snap.body_option_selections };
    if (snap.drd_srd)                drdSrdEnabled           = { ...snap.drd_srd };
    // Pin the saved body-variable values (EPS/PU thicknesses, by name) so the
    // recompute reproduces them regardless of later global copy-on-switches.
    editBodyVarOverrides = (saved && saved.body_variables && Object.keys(saved.body_variables).length)
      ? { ...saved.body_variables } : null;
    // RT8 — every pending quote is edited from its SAVED lines (frozen mode), snapshot or not; the legacy
    // replay (include_all_items + saved prices as overrides) is retired on this path. It could not carry a
    // deleted row and read today's section, waste and formula text.
    editReplay = null;

    // Restore the saved discount so the Net Total reproduces on edit.
    discountKind  = (payload.discount_kind === 'percent' || payload.discount_kind === 'amount')
                    ? payload.discount_kind : null;
    discountInput = discountKind ? (+payload.discount_input || 0) : 0;

    // 3) Price overrides — prefer the full snapshot (carries originalPrice +
    //    reason); else rebuild from the saved by-bom map.
    if (snap.price_overrides && Object.keys(snap.price_overrides).length) {
      priceOverrides = JSON.parse(JSON.stringify(snap.price_overrides));
    } else {
      rebuildOverridesFromSaved(payload.overrides, payload.override_reasons);
    }
    // RT13 — and the quantities set for this quote, the same way (snapshot, else the saved by-BOM map)
    _restoreQtyOverrides(snap.qty_overrides, payload.qty_overrides, payload.qty_override_reasons);
    saveOverridesToSession();

    // 4) Profit ratio + chassis selection.
    restoreEditRatio(payload.ratio_value, snap.ratio);
    await restoreChassisSelection(snap.chassis || payload.chassis);

    // 4b) Reconstruct EXTRAS (optional sections) from the SAVED RESULT — the
    //     ground truth for what was actually included. This makes extras
    //     re-balance even for quotes saved before the UI snapshot existed.
    restoreOptionalSectionsFromResult(tid, saved && saved.items);

    // 5) Reflect every restored selection in the body-options panel + BOM table.
    try { renderBodyOptions(bomData); } catch (_) {}
    refreshBomDisplay();

    editingRecordId    = recordId;
    editingVersion     = payload.version || 1;
    editingQuoteNumber = payload.quote_number || null;
    editingChain       = _chainOf(payload);   // RT10
    // v1.52 — re-select who this costing is FOR, so an admin who only fixes a price
    // saves it back to the same person instead of silently taking it over.
    setCaptureFor(payload.sales_rep_user_id, payload.sales_rep_username);
    showEditBanner(payload);

    // 6) RT8 — NO calculation on open. The screen shows the stored copy, to the cent: every line (a line whose
    //    template row has since gone included), every section total, the summary, margin, ratio, discount and
    //    net. Recalculations from here replay the saved lines on the server (frozen_record_id). The difference
    //    today's prices would make is worked out in the background and shown on the quiet line; it never
    //    replaces the figures on screen.
    const meta = {
      recordId: +recordId, saved, savedAt: payload.saved_at || null, quoteNumber: payload.quote_number || null,
      version: payload.version || 1, library: payload.frozen_library || 'none', repair: false,
      // the saved option state the re-price lays over today's defaults: the UI snapshot, else (a record saved
      // before the snapshot existed) its selection snapshot — the same fallback the display above used
      snap: Object.keys(snap).length ? snap : { body_option_selections: payload.body_option_selections || {} },
      dims: payload.dimensions || {}, reason: payload.frozen_reason || null,
    };
    if (payload.frozen_capable && saved && Array.isArray(saved.items)) {
      frozen = meta;
    } else {
      // ratified default 10: a record whose saved copy cannot be replayed opens READ-ONLY, with re-pricing as the
      // way to edit it
      _frozenReadOnly = true;
      _frozenReadOnlyMeta = meta;
    }
    if (saved && Array.isArray(saved.items)) {
      // a record saved before the summary fields existed (no category_totals) still opens, read-only, with what
      // it has: the renderers get the shape they expect
      const shown = { ...saved, category_totals: saved.category_totals || {}, grand_total: Number(saved.grand_total) || 0 };
      lastResult = shown;
      lastCalcPayload = frozen ? _buildFrozenPayload(tid) : _buildCalcPayload(tid);
      lastResultPayload = lastCalcPayload;
      lastBodyVars   = saved.body_variables           || {};
      lastFormulaLib = saved.formula_library_resolved || {};
      lastGlobalVars = saved.global_variables         || {};
      _publishHelpContext(shown);
      renderSummary(shown);
      renderBOMWithCosts(saved.items, bomData);
      // RT6 under RT8 — the saved quote's breaches of its family's current rule (from the record, no calculation):
      // listed in red; Remove on a frozen quote points to re-pricing, where it works
      renderRuleBreaches(payload.rule_breaches || []);
      renderRuleUnclassified([]);
    }
    _setDisabled('approve-btn', !frozen);
    _applyFrozenLock();
    _renderFrozenLine(null, meta.reason);
    _calcSuspended = false;
    clearTimeout(calcTimer);
    _frozenDriftCheck();   // background — never touches the figures on screen

    toast(`Editing ${editingQuoteNumber || ('#'+recordId)} · ${revLabel(editingVersion)}`, 'info');
  } catch (e) {
    toast('Failed to load costing for editing: ' + e.message, 'error');
  } finally {
    _calcSuspended = false;   // RT8 — never left on by a failed open
    doneLoading();
  }
}

// Show / refresh the sticky "you are editing" banner at the top of the calculator.
function showEditBanner(payload) {
  const bar = document.getElementById('edit-mode-banner');
  if (!bar) return;
  const custName = (payload && payload.customer_id && allCustomers.length)
    ? (allCustomers.find(c => String(c.id) === String(payload.customer_id))?.name || '')
    : '';
  const idLabel = editingQuoteNumber || ('#' + editingRecordId);
  // RT10 — the edited revision's REV; editing an OLDER one says which REV is the latest, in one plain line with a
  // link to it (never blocks: Save as Rev. from an older one still numbers after the whole chain)
  const ch = (typeof editingChain !== 'undefined' && editingChain) || {};
  const older = ch.is_latest === false && ch.latest_id && String(ch.latest_id) !== String(editingRecordId);
  const latestLine = older
    ? `<div data-testid="edit-banner-latest" style="margin-top:4px;font-size:12px;color:var(--orange)">REV ${escHtml(String(ch.latest_rev))} is the latest. ` +
      `<a href="${escHtml(_skinnify(window.location.pathname))}?edit=${encodeURIComponent(ch.latest_id)}" style="color:var(--blue-hi);font-weight:600;text-decoration:underline">Open it instead?</a></div>`
    : '';
  document.getElementById('edit-banner-text').innerHTML =
    `✏️ Editing <strong>${escHtml(idLabel)}</strong> · <span data-testid="edit-banner-rev">${revLabel(editingVersion)}</span>` +
    (custName ? ` · ${escHtml(custName)}` : '') +
    ` <span style="color:var(--text-dim)">— saving will ask to overwrite the original or save a new revision</span>` + latestLine;
  bar.classList.remove('hidden');
}

// Leave edit mode and start a clean calculation.
function cancelEdit() {
  editingRecordId = null;
  editReplay = null;
  editBodyVarOverrides = null;
  frozen = null; repricedFrom = null; _frozenReadOnly = false; _frozenReadOnlyMeta = null;   // RT8
  // v1.39.8 — this JS is shared by /calculator (dark legacy) and /mes/calculator
  // (MES skin, embedded in /costings/new). A hardcoded '/calculator' dumped the
  // MES iframe onto the dark theme on Cancel; pathname keeps the skin we were
  // served on and still drops the ?edit=… query for a clean calculator.
  window.location.href = _skinnify(window.location.pathname);
}

// Restore the saved profit-ratio dropdown selection. Prefer the exact saved
// option value; fall back to a numeric match on ratio_value.
function restoreEditRatio(ratioValue, snapRatio) {
  const sel = document.getElementById('f-ratio');
  if (!sel) return;
  if (snapRatio != null && snapRatio !== '' &&
      [...sel.options].some(o => o.value === String(snapRatio))) {
    sel.value = String(snapRatio);
    return;
  }
  if (ratioValue != null) {
    const m = [...sel.options].find(o => o.value !== '' &&
      Math.abs(parseFloat(o.value) - Number(ratioValue)) < 1e-6);
    if (m) sel.value = m.value;
  }
}

// WO v4.30 — a brand-new costing opens with the ratio defaulted to 55%. Edit (?edit=) restores the saved
// ratio and copy (?from=) restores the source ratio (both via restoreEditRatio), so neither uses this.
// Guarded on an empty selection so a restored last-session draft keeps the ratio already chosen.
function defaultNewRatio() {
  const sel = document.getElementById('f-ratio');
  if (sel && !sel.value) sel.value = '0.55';   // 0.55 = the "55%" option
}

// Re-open the chassis panel and restore every chassis dropdown from the saved
// selection (mirrors restoreLastSession's chassis block).
async function restoreChassisSelection(ch) {
  if (!ch || !ch.enabled) return;
  const chOn = document.getElementById('f-chassis-on');
  const wrap = document.getElementById('chassis-fields');
  if (chOn) chOn.checked = true;
  if (wrap) wrap.style.display = '';
  try { await _loadChassisOptions(); } catch (_) {}
  const setv = (id, val) => {
    const el = document.getElementById(id);
    if (el && val != null && val !== '') el.value = val;
  };
  setv('f-ch-length',     ch.length);
  setv('f-ch-axles',      ch.axle_count);
  setv('f-ch-tyre-style', ch.tyre_style);
  try { _refreshChassisDropdowns(); } catch (_) {}
  setv('f-ch-suspension', ch.suspension_id);
  setv('f-ch-brake',      ch.brake_id);
  setv('f-ch-tyre',       ch.tyre_id);
  setv('f-ch-rim',        ch.rim_id);
  setv('f-ch-lift-type',  ch.lift_type_id);
  setv('f-ch-lift-count', ch.lift_count);
  try { _updateChassisCounts(); } catch (_) {}
}

// Reconstruct the EXTRAS / OPTIONAL EXTRAS state from a saved result's items —
// the ground truth for what was included. A section is ON if it has any included
// item; items left out inside an ON section become per-row exclusions. Sections
// with nothing included stay off (the backend default-excludes them). Works with
// or without a UI snapshot, so saved extras always re-balance on edit.
function restoreOptionalSectionsFromResult(tid, items) {
  if (!window.OptionalSections || !Array.isArray(items) || !tid) return;
  // v1.42 — key off inclusion only, NOT the save-time section_is_optional flag.
  // A section can become optional after the save (the OPTIONAL-name-prefix rule,
  // or an admin flagging it later): filtering on the saved flag would default-
  // exclude those lines on reopen and silently drop the total. Enabling a
  // non-optional section is a server-side no-op, so the wider set is safe.
  const enabled = new Set();
  items.forEach(it => {
    if (it && !it.excluded && it.bom_section_id != null) {
      enabled.add(+it.bom_section_id);
    }
  });
  // v1.43 — the rowExcl store maps to user_excluded_bom_ids (a FORCE exclusion),
  // so it may only ever hold rows from OPTIONAL-behaving sections. The v1.42
  // relaxation swept condition-excluded rows from NORMAL sections in here too;
  // those exclusions are DYNAMIC (server gating re-derives them on every calc)
  // and force-pinning them froze radio flips as "Excluded by user" (N9950-class
  // report, 20 Jul). Optional-behaving = save-time flag OR the OPTIONAL name
  // prefix (covers sections that became optional-by-name after the save).
  const rowExcl = new Set();
  items.forEach(it => {
    if (!it || it.bom_section_id == null) return;
    const _optish = it.section_is_optional
      || (it.bom_section || '').trim().toUpperCase().startsWith('OPTIONAL');
    if (!_optish) return;
    const bid = it.bom_id != null ? it.bom_id : it.id;
    if (bid == null) return;
    if (enabled.has(+it.bom_section_id) && it.excluded) rowExcl.add(+bid);
  });
  window.OptionalSections.saveEnabled(+tid, enabled);
  window.OptionalSections.saveRowExcl(+tid, 'c1', rowExcl);
}

// Build an edit-replay descriptor from a saved result so a legacy (snapshot-less)
// costing recomputes to exactly its saved figures: include ONLY the saved-included
// rows (force-exclude every other BOM row), pinning each line's saved formula and
// unit price. This sidesteps reverse-engineering configurator gating and survives
// global drift — body-option changes, EPS/PU copy-on-switch (which rewrites BOM
// formulas), and price changes — by replaying the frozen result.
function buildEditReplay(savedItems) {
  if (!Array.isArray(savedItems) || !Array.isArray(bomData)) return null;
  const inclIds = new Set();
  savedItems.forEach(it => {
    if (it && !it.excluded) {
      const b = it.bom_id != null ? it.bom_id : it.id;
      if (b != null) inclIds.add(+b);
    }
  });
  const userExcluded = bomData.map(r => r.id).filter(id => !inclIds.has(+id));
  const formulaOverrides = {}, savedPrices = {}, optionalEnabled = new Set();
  savedItems.forEach(it => {
    const b = it && (it.bom_id != null ? it.bom_id : it.id);
    if (b == null || it.excluded) return;
    if (it.formula != null)    formulaOverrides[String(b)] = it.formula;
    if (it.unit_price != null) savedPrices[String(b)]      = it.unit_price;
    // v1.42 — every included section rides the enabled set (not just save-time
    // optional ones) so sections that BECAME optional since the save replay
    // included, mirroring restoreOptionalSectionsFromResult.
    if (it.bom_section_id != null) optionalEnabled.add(+it.bom_section_id);
  });
  return { userExcluded, formulaOverrides, savedPrices, optionalEnabled: [...optionalEnabled] };
}

// Build the complete UI snapshot persisted with a saved costing so a later edit
// can reconstruct the calculator exactly. Captures every store that feeds the
// /api/approve payload, plus body-variable values for drift detection.
function _buildUiSnapshot() {
  // Legacy replay edits intentionally stay snapshot-less: the live stores weren't
  // reconstructed (we replay the saved result instead), so a snapshot would be
  // misleading. Keeping it null means the next edit replays the new result too.
  if (editReplay) return null;
  const tidVal = document.getElementById('trailer-select')?.value;
  if (!tidVal) return null;
  const tid = +tidVal;
  const bodyVars = {};
  (bomData || []).forEach(r => {
    if (r && r.variable_value != null) bodyVars[String(r.id)] = Number(r.variable_value);
  });
  const snap = {
    body_option_selections:    { ...bodyOptionSelections },
    drd_srd:                   { ...drdSrdEnabled },
    draft_flag_state:          { ...draftFlagState },
    draft_flag_vars:           { ...draftFlagVars },   // v1.53 name-only thicknesses (metres)
    draft_category_radio:      { ...draftCategoryRadioState },
    draft_masterless_cat:      { ...draftMasterlessCatState },
    draft_folder:              { ...draftFolderState },
    optional_sections_enabled: window.OptionalSections ? [...window.OptionalSections.loadEnabled(tid)] : [],
    optional_row_excl:         window.OptionalSections ? [...window.OptionalSections.loadRowExcl(tid, 'c1')] : [],
    price_overrides:           JSON.parse(JSON.stringify(priceOverrides || {})),
    ratio:                     document.getElementById('f-ratio')?.value || '',
    chassis:                   getChassisSelection(),
    body_variables:            bodyVars,
  };
  // RT13 — the quote's quantities (only when it has one, so every other snapshot is stored as before)
  if (Object.keys(qtyOverrides || {}).length) snap.qty_overrides = JSON.parse(JSON.stringify(qtyOverrides));
  return snap;
}

// Acceptance gate: confirm the freshly-recomputed edit matches the saved quote.
// Compares both the selling price AND the manufacturing (pre-ratio) total. If
// anything drifts, the original figures are restored to the panel and a clear
// warning is shown — so the user always sees a balanced load and is told when
// re-costing moved a number (e.g. a global price or insulation-thickness change
// since the quote was saved).
function verifyEditBalance(saved) {
  const banner = document.getElementById('edit-banner-balance');
  if (!saved || typeof lastResult === 'undefined' || !lastResult) {
    if (banner) banner.innerHTML = '';
    return;
  }
  const num = v => Number(v) || 0;
  // /api/calculate returns selling_price PRE-ratio (the summary panel applies the
  // profit ratio client-side), whereas the saved record stores it POST-ratio. So
  // derive the selling price the SAME way for both — (manufacturing + margin) ÷
  // ratio — instead of trusting the stored field, else we'd compare unlike values.
  const ratio = parseFloat(document.getElementById('f-ratio')?.value);
  const useRatio = !isNaN(ratio) && ratio > 0;
  const sellOf = r => {
    const withMargin = num(r.grand_total) + num(r.profit_amount);
    return useRatio ? withMargin / ratio : withMargin;
  };
  const savedSell = sellOf(saved);
  const liveSell  = sellOf(lastResult);
  const savedMfg  = num(saved.grand_total);
  const liveMfg   = num(lastResult.grand_total);
  const TOL = 1.0;  // 1 currency unit — absorbs cent-level rounding only
  const balanced = Math.abs(savedSell - liveSell) <= TOL &&
                   Math.abs(savedMfg  - liveMfg)  <= TOL;
  if (!banner) return;
  if (balanced) {
    banner.innerHTML =
      `<span style="color:#4ade80">✓ Balanced with the saved quote — Total ${fmt(savedSell)}` +
      (savedMfg ? ` · Mfg ${fmt(savedMfg)}` : '') + `</span>`;
    return;
  }
  // Drift — restore the saved figures so the displayed load matches the quote,
  // and explain precisely what re-costing changed.
  lastResult = saved;
  try { renderSummary(saved); } catch (_) {}
  try { if (saved.items) renderBOMWithCosts(saved.items, bomData); } catch (_) {}
  const dSell = liveSell - savedSell;
  const sign  = dSell >= 0 ? '+' : '−';
  banner.innerHTML =
    `<span style="color:#ffb340">⚠ Re-costing with current prices/formulas would change the total by ` +
    `${sign}${fmt(Math.abs(dSell))} (saved ${fmt(savedSell)} → now ${fmt(liveSell)}). ` +
    `Showing the saved figures; your next edit switches to the updated ones.</span>`;
}

// ═══ RT8 (v1.62.0) — a re-opened quote is the saved quote ═══════════════════════════════════════════════════════
// Michael's rule (19 Oct 2026): when a quote is saved, an exact copy is saved, and anyone editing that quote gets
// that exact copy back. Today's template and prices enter a saved quote only when a user asks for them, after
// seeing line by line what would change.
//
// FROZEN mode (`frozen` set): the screen shows the stored lines; every recalculation goes to the server with
// frozen_record_id and replays those lines (services/frozen_quote) at the user's size / margin / ratio / discount /
// price overrides / optional extras / free-hand lines. Body options, thicknesses, the foam grade and the chassis
// are LOCKED (the options that were not quoted were never stored); changing them goes through re-pricing.
// RE-PRICED mode (`repricedFrom` set): today's template and prices, after the user saw the comparison and
// clicked Apply; saves as a NEW REVISION only, and the revision records the comparison.
// The quiet line under the edit banner replaces the old orange drift banner: the difference today's prices would
// make is worked out in the background and never replaces the displayed quote.

function _fmtSavedAt(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });
}

// The figures the user sees — sent with every frozen or re-priced save; the server's own computation must equal
// them to the cent or nothing is saved (ratified default 5).
function _screenTotals() {
  if (!lastResult) return null;
  const disc = computeDiscount(lastGrossTotal);
  return { grand_total: lastResult.grand_total, net_total: disc.net };
}

// A frozen size change the saved copy cannot price: the inputs go back to the saved ones.
function _frozenRevertInputs() {
  if (!frozen || !frozen.dims) return;
  const d = frozen.dims;
  const set = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.value = v; };
  set('f-length', d.length); set('f-width', d.width); set('f-height', d.height);
  set('f-floor-thick', d.floor_thickness); set('f-panel-thick', d.panel_thickness);
  set('f-insul-thick', d.insulation_thickness); set('f-axles', d.num_axles); set('f-doors', d.num_doors);
}

// ── the lock ────────────────────────────────────────────────────────────────
const FROZEN_LOCK_TEXT = 'Options and chassis are as saved. To change them, click Update to today’s prices; '
  + 'this saves as a new revision.';
const _CHASSIS_INPUT_IDS = ['f-chassis-on', 'f-ch-length', 'f-ch-axles', 'f-ch-tyre-style', 'f-ch-suspension',
                            'f-ch-brake', 'f-ch-tyre', 'f-ch-rim', 'f-ch-lift-type', 'f-ch-lift-count'];
const _DIM_INPUT_IDS = ['f-length', 'f-width', 'f-height', 'f-margin', 'f-ratio'];

function _lockNote(host, id, text, before) {
  let note = document.getElementById(id);
  if (!text) { if (note) note.remove(); return; }
  if (!note) {
    note = document.createElement('div');
    note.id = id;
    note.setAttribute('data-testid', id);
    note.setAttribute('role', 'note');
    note.style.cssText = 'margin:0 0 10px;padding:7px 10px;border:1px solid rgba(88,166,255,.45);border-radius:6px;'
      + 'background:rgba(88,166,255,.08);color:var(--text);font-size:11px;line-height:1.4';
    if (host) host.insertBefore(note, before || host.firstChild);
  }
  note.textContent = text;
}

// Applied after every render of the options panel while a quote is frozen or read-only; removed otherwise.
function _applyFrozenLock() {
  const on = !!frozen || _frozenReadOnly;
  const list = document.getElementById('body-options-list');
  const section = document.getElementById('body-options-section');
  const chassisPane = document.getElementById('cfg-pane-chassis');
  if (list) {
    list.querySelectorAll('input, select, button').forEach(el => { el.disabled = on; });
    list.querySelectorAll('.bv-edit').forEach(el => {
      el.style.pointerEvents = on ? 'none' : '';
      el.style.borderBottom = on ? 'none' : '';
      if (on) el.title = 'As saved';
    });
  }
  document.querySelectorAll('#insulation-foam-block input').forEach(el => { el.disabled = on; });
  const paste = document.getElementById('excel-paste-btn');
  if (paste) paste.disabled = on;
  _CHASSIS_INPUT_IDS.forEach(id => { const el = document.getElementById(id); if (el) el.disabled = on; });
  _DIM_INPUT_IDS.forEach(id => { const el = document.getElementById(id); if (el) el.disabled = _frozenReadOnly; });
  const hdr = section ? section.children[0] : null;
  _lockNote(section, 'frozen-options-note', on ? FROZEN_LOCK_TEXT : '', hdr ? hdr.nextSibling : null);
  _lockNote(chassisPane, 'frozen-chassis-note', on ? FROZEN_LOCK_TEXT : '', chassisPane ? chassisPane.firstChild : null);
}

// ── the quiet line ──────────────────────────────────────────────────────────
// "Saved prices of <date> · today's prices would change the total by −R5,848.16 · [View changes] [Update to
// today's prices]". Nothing here ever touches the figures on screen.
let _lastReprice = null;   // the last reprice-preview response for the open quote

function _renderFrozenLine(preview, readOnlyReason, errorText) {
  const el = document.getElementById('edit-banner-balance');
  if (!el) return;
  const on = !!frozen || _frozenReadOnly;
  if (!on) { el.innerHTML = ''; return; }
  const savedAt = frozen ? frozen.savedAt : (_frozenReadOnlyMeta && _frozenReadOnlyMeta.savedAt);
  const dateTxt = _fmtSavedAt(savedAt);
  const parts = [];
  if (_frozenReadOnly) {
    parts.push(`<span data-testid="frozen-readonly">Saved before frozen editing: use Update to today’s prices to edit`
      + (readOnlyReason ? ` <span style="color:var(--text-dim)">(${escHtml(readOnlyReason)})</span>` : '') + `</span>`);
  } else {
    parts.push(`<span data-testid="frozen-saved-line">Saved prices${dateTxt ? ' of ' + escHtml(dateTxt) : ''}</span>`);
  }
  if (errorText) {
    parts.push(`<span style="color:var(--text-dim)">today’s prices could not be checked (${escHtml(errorText)})</span>`);
  } else if (!preview) {
    parts.push(`<span style="color:var(--text-dim)" data-testid="frozen-drift-pending">checking today’s prices…</span>`);
  } else {
    const t = (preview.comparison && preview.comparison.totals) || {};
    const dSell = Number(t.delta_selling || 0);
    const dNet = Number(t.delta_net || 0);
    const hasDisc = !!(discountKind && discountInput);
    const d = hasDisc ? dNet : dSell;
    const sign = d < 0 ? '−' : '+';
    const c = (preview.comparison && preview.comparison.counts) || {};
    const anyLine = (c.removed || 0) + (c.added || 0) + (c.qty || 0) + (c.price || 0) + (c.renamed || 0);
    if (Math.abs(d) < 0.005 && !anyLine) {
      parts.push(`<span data-testid="frozen-drift" data-delta="0">today’s prices would not change the total</span>`);
    } else {
      parts.push(`<span data-testid="frozen-drift" data-delta="${d.toFixed(2)}">today’s prices would change the `
        + `${hasDisc ? 'net total' : 'total'} by ${sign}${fmt(Math.abs(d))}</span>`);
    }
  }
  const btn = (label, mode, testid) =>
    `<button type="button" class="btn btn-outline btn-sm" data-testid="${testid}" style="font-size:11px;padding:2px 9px" `
    + `onclick="openRepriceModal('${mode}')">${label}</button>`;
  parts.push(btn('View changes', 'view', 'frozen-view-changes'));
  parts.push(btn('Update to today’s prices', 'apply', 'frozen-update-prices'));
  el.innerHTML = `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${parts.map(p => `<span>${p}</span>`).join('<span style="color:var(--text-dim)">·</span>')}</div>`;
}

// ── today's option state and the OVERLAY rule ───────────────────────────────
// A saved snapshot is laid OVER today's defaults: an option group created after the save keeps its template
// default instead of ending up with nothing selected (the N10022 mechanism, RT8_RETURN_1 §1.2). Used by the
// re-price (here), by copies, by the last-session restore and by the return-trip restore.
function _captureOptionState() {
  return {
    bodyOptionSelections:    { ...bodyOptionSelections },
    drdSrdEnabled:           { ...drdSrdEnabled },
    draftFlagState:          { ...draftFlagState },
    draftFlagVars:           { ...draftFlagVars },
    draftCategoryRadioState: { ...draftCategoryRadioState },
    draftMasterlessCatState: { ...draftMasterlessCatState },
    draftFolderState:        { ...draftFolderState },
  };
}

function _overlaySnapshot(today, snap) {
  const t = today || {}, s = snap || {};
  return {
    bodyOptionSelections:    { ...(t.bodyOptionSelections || {}),    ...(s.body_option_selections || {}) },
    drdSrdEnabled:           { ...(t.drdSrdEnabled || {}),           ...(s.drd_srd || {}) },
    draftFlagState:          { ...(t.draftFlagState || {}),          ...(s.draft_flag_state || {}) },
    draftFlagVars:           { ...(t.draftFlagVars || {}),           ...(s.draft_flag_vars || {}) },
    draftCategoryRadioState: { ...(t.draftCategoryRadioState || {}), ...(s.draft_category_radio || {}) },
    draftMasterlessCatState: { ...(t.draftMasterlessCatState || {}), ...(s.draft_masterless_cat || {}) },
    draftFolderState:        { ...(t.draftFolderState || {}),        ...(s.draft_folder || {}) },
  };
}

function _applyOptionState(st) {
  bodyOptionSelections    = { ...st.bodyOptionSelections };
  drdSrdEnabled           = { ...st.drdSrdEnabled };
  draftFlagState          = { ...st.draftFlagState };
  draftFlagVars           = { ...st.draftFlagVars };
  draftCategoryRadioState = { ...st.draftCategoryRadioState };
  draftMasterlessCatState = { ...st.draftMasterlessCatState };
  draftFolderState        = { ...st.draftFolderState };
}

// Run fn with the option globals swapped for `st` (synchronous: nothing else can observe the swap).
function _withOptionState(st, fn) {
  const keep = _captureOptionState();
  _applyOptionState(st);
  try { return fn(); } finally { _applyOptionState(keep); }
}

// A draft category's master row ids on this body — the module-level twin of renderBodyOptionsFromDraft's
// midsForCategory (section-name path through the configurator tree, material-name fallback).
function _draftCategoryMids(node) {
  const key = (node && (node.sourceCategoryKey || '') || '').toUpperCase();
  if (!key) return [];
  const out = [];
  if (configuratorTree && configuratorTree.groups) {
    const visitOption = (opt) => {
      const m = /^opt-m(\d+)$/.exec(opt.id || '');
      const ownerId = m ? Number(m[1]) : null;
      (opt.sections || []).forEach(s => {
        if ((s.name || '').toUpperCase() === key && ownerId != null && !out.includes(ownerId)) out.push(ownerId);
      });
      (opt.linkedFlagGroups || []).forEach(fg => (fg.options || []).forEach(visitOption));
    };
    configuratorTree.groups.forEach(g => {
      (g.options || []).forEach(visitOption);
      (g.sections || []).forEach(s => {
        const ownerId = s.bodyOptionMasterId != null ? Number(s.bodyOptionMasterId) : null;
        if ((s.name || '').toUpperCase() === key && ownerId != null && !out.includes(ownerId)) out.push(ownerId);
      });
    });
  }
  (bomData || []).forEach(r => {
    if (r.is_body_option && (r.material_name || '').toUpperCase() === key && !out.includes(r.id)) out.push(r.id);
  });
  return out;
}

// The option groups the template has that the saved snapshot does not know (created after the save), each with
// its template default. A category radio group without a default blocks Apply until the user picks (ratified
// default 3); every other kind has a default by construction (on/off, the folder's value).
function _newOptionGroups(snap) {
  const tid = +(document.getElementById('trailer-select')?.value || 0);
  const draft = tid ? _readSettingsDraft(tid) : null;
  if (!draft || !draft.nodes) return [];
  const s = snap || {};
  const sel = s.body_option_selections || {}, radio = s.draft_category_radio || {}, flags = s.draft_flag_state || {},
        mcat = s.draft_masterless_cat || {}, folders = s.draft_folder || {};
  const nodes = draft.nodes;
  const parentLabel = pid => (nodes[pid] && nodes[pid].label) || 'Body options';
  const out = [];

  // category radio groups (the N10022 shape)
  const groups = new Map();
  Object.values(nodes).filter(n => n && n.type === 'category' && (n.selectionMode || 'container') === 'radio')
    .forEach(n => { const k = String(n.parentId || 'root'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); });
  groups.forEach((members, pid) => {
    const known = (pid in radio) || members.some(n => _draftCategoryMids(n).some(m => String(m) in sel));
    if (known) return;
    const mems = members.map(n => {
      const mids = _draftCategoryMids(n);
      const isDefault = Number(n.selectionValue) === 1
        || mids.some(m => { const r = (bomData || []).find(b => b.id === m); return !!(r && r.body_option_default); });
      return { key: String(n.id), label: n.label || n.sourceCategoryKey || '', isDefault, mids, catKey: n.sourceCategoryKey || null };
    });
    const def = mems.find(m => m.isDefault) || null;
    const gkey = 'cat:' + pid;
    const chosen = _overlayPicks[gkey] || (def ? def.key : null);
    out.push({ key: gkey, kind: 'category_radio', label: parentLabel(pid), parentKey: pid, members: mems,
               default: def ? def.key : null, chosen, blocking: !chosen,
               chosen_label: chosen ? ((mems.find(m => m.key === chosen) || {}).label || '') : null,
               is_default: !!(chosen && def && chosen === def.key) });
  });

  // flag radio groups: at most one on; "none" is a valid default
  const fgroups = new Map();
  Object.values(nodes).filter(n => n && n.type === 'flag' && (n.flagMode || 'tickbox') === 'radio')
    .forEach(n => { const k = String(n.parentId || 'root'); if (!fgroups.has(k)) fgroups.set(k, []); fgroups.get(k).push(n); });
  const flagKnown = n => n.flagBindingId ? (String(n.flagBindingId) in sel) : ((n.flagBindingName || n.label || '') in flags);
  fgroups.forEach((members, pid) => {
    if (members.some(flagKnown)) return;
    const def = members.find(n => Number(n.flagValue) === 1) || null;
    out.push({ key: 'flag:' + pid, kind: 'flag_radio', label: parentLabel(pid), parentKey: pid,
               members: members.map(n => ({ key: String(n.id), label: n.label || n.flagBindingName || '', isDefault: Number(n.flagValue) === 1 })),
               default: def ? String(def.id) : 'none', chosen: def ? String(def.id) : 'none', blocking: false,
               chosen_label: def ? (def.label || def.flagBindingName || '') : 'none', is_default: true });
  });

  // tickbox flags, masterless tickbox categories, master-bearing tickbox categories, radio/tickbox folders:
  // on/off from the template, always a default
  Object.values(nodes).filter(n => n && n.type === 'flag' && (n.flagMode || 'tickbox') === 'tickbox' && !flagKnown(n))
    .forEach(n => out.push({ key: 'flag:' + n.id, kind: 'flag_tickbox', label: n.label || n.flagBindingName || '',
                             members: [], default: Number(n.flagValue) === 1 ? 'on' : 'off',
                             chosen: Number(n.flagValue) === 1 ? 'on' : 'off', blocking: false,
                             chosen_label: Number(n.flagValue) === 1 ? 'on' : 'off', is_default: true }));
  Object.values(nodes).filter(n => n && n.type === 'category' && (n.selectionMode || 'container') === 'tickbox')
    .forEach(n => {
      const mids = _draftCategoryMids(n);
      const known = mids.length ? mids.some(m => String(m) in sel) : ((n.sourceCategoryKey || '') in mcat);
      if (known) return;
      const on = Number(n.selectionValue) === 1
        || mids.some(m => { const r = (bomData || []).find(b => b.id === m); return !!(r && r.body_option_default); });
      out.push({ key: 'tick:' + n.id, kind: 'category_tickbox', label: n.label || n.sourceCategoryKey || '', members: [],
                 default: on ? 'on' : 'off', chosen: on ? 'on' : 'off', blocking: false, chosen_label: on ? 'on' : 'off', is_default: true });
    });
  Object.values(nodes).filter(n => n && n.type === 'folder' && ['radio', 'tickbox'].includes(n.folderMode || 'container'))
    .forEach(n => {
      if (String(n.id) in folders) return;
      const on = Number(n.folderValue) === 1;
      out.push({ key: 'folder:' + n.id, kind: 'folder', label: n.label || '', members: [], default: on ? 'on' : 'off',
                 chosen: on ? 'on' : 'off', blocking: false, chosen_label: on ? 'on' : 'off', is_default: true });
    });
  return out;
}

// Today's defaults with the saved snapshot laid over them, the user's picks for new groups applied, and every
// category radio group left with at most one member on (the snapshot's, where both could be).
function _overlayState() {
  const snap = frozen ? (frozen.snap || {}) : (_frozenReadOnlyMeta ? (_frozenReadOnlyMeta.snap || {}) : {});
  const st = _overlaySnapshot(_todayOptionState, snap);
  const sel = snap.body_option_selections || {};
  _newOptionGroups(snap).forEach(g => {
    if (g.kind !== 'category_radio') return;
    g.members.forEach(m => {
      const on = !!g.chosen && m.key === g.chosen;
      m.mids.forEach(mid => { st.bodyOptionSelections[String(mid)] = on; });
      if (on && !m.mids.length && m.catKey) st.draftCategoryRadioState[String(g.parentKey)] = m.catKey;
    });
  });
  // a radio group where today's default AND the snapshot's choice are both on: the snapshot's wins
  const tid = +(document.getElementById('trailer-select')?.value || 0);
  const draft = tid ? _readSettingsDraft(tid) : null;
  if (draft && draft.nodes) {
    const groups = new Map();
    Object.values(draft.nodes).filter(n => n && n.type === 'category' && (n.selectionMode || 'container') === 'radio')
      .forEach(n => { const k = String(n.parentId || 'root'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); });
    groups.forEach(members => {
      const withMids = members.map(n => ({ n, mids: _draftCategoryMids(n) })).filter(x => x.mids.length);
      const on = withMids.filter(x => x.mids.some(m => !!st.bodyOptionSelections[String(m)]));
      if (on.length <= 1) return;
      const keep = on.find(x => x.mids.some(m => sel[String(m)] === true)) || on[0];
      on.forEach(x => { if (x !== keep) x.mids.forEach(m => { st.bodyOptionSelections[String(m)] = false; }); });
    });
  }
  return st;
}

// ── the re-price preview (the quiet line's figure, and the "View changes" comparison) ───────────────────────
function _repricePayload() {
  const tid = document.getElementById('trailer-select')?.value;
  let payload;
  if (repairMode) {
    payload = _buildRepairPayload();
  } else {
    payload = _withOptionState(_overlayState(), () => _buildCalcPayload(tid));
    delete payload.frozen_record_id;
    const r = parseFloat(document.getElementById('f-ratio')?.value);
    payload.ratio_value = (!isNaN(r) && r > 0) ? r : null;
    payload.ratio_label = document.getElementById('f-ratio')?.selectedOptions?.[0]?.text || null;
    payload.discount_kind = discountKind;
    payload.discount_input = discountKind ? discountInput : null;
    const snap = frozen ? (frozen.snap || {}) : (_frozenReadOnlyMeta ? (_frozenReadOnlyMeta.snap || {}) : {});
    payload.new_options = _newOptionGroups(snap).map(g => ({
      key: g.key, kind: g.kind, label: `${g.label}: new option`, chosen: g.chosen,
      chosen_label: g.chosen_label, is_default: g.is_default,
      text: `${g.label}: new option → ${g.chosen_label || 'not chosen'}${g.chosen ? (g.is_default ? ' (default)' : ' (your pick)') : ''}`,
      members: g.members.map(m => ({ key: m.key, label: m.label, is_default: m.isDefault })),
    }));
  }
  return payload;
}

async function _frozenDriftCheck() {
  const rid = frozen ? frozen.recordId : (_frozenReadOnlyMeta ? _frozenReadOnlyMeta.recordId : null);
  if (!rid) return null;
  try {
    const r = await api('POST', `/api/calculations/${rid}/reprice-preview`, _repricePayload());
    const still = frozen ? frozen.recordId === rid : (_frozenReadOnlyMeta && _frozenReadOnlyMeta.recordId === rid);
    if (!still) return null;
    _lastReprice = r;
    _renderFrozenLine(r, _frozenReadOnlyMeta ? _frozenReadOnlyMeta.reason : null);
    return r;
  } catch (e) {
    _renderFrozenLine(null, _frozenReadOnlyMeta ? _frozenReadOnlyMeta.reason : null, e && e.message ? e.message : String(e));
    return null;
  }
}

const _REPRICE_KIND_LABEL = {
  removed_from_template: 'removed from template', removed: 'removed', added: 'added', qty: 'quantity',
  price: 'unit price', qty_price: 'quantity + unit price', renamed: 'renamed', moved: 'moved',
};

function _renderRepriceBody(r, mode) {
  const c = r.comparison || {};
  const t = c.totals || {};
  const lines = c.lines || [];
  const q = v => (v == null ? '' : (Math.round(Number(v) * 10000) / 10000).toString());
  let html = '';
  // new options (an option group created after the save), with a pick where the template has no default
  const newOpts = c.new_options || [];
  if (newOpts.length) {
    html += `<div style="margin-bottom:10px"><div style="font-size:10px;letter-spacing:1px;text-transform:uppercase;color:var(--text-dim);margin-bottom:4px">New options since the save</div>`;
    newOpts.forEach(o => {
      html += `<div style="padding:4px 0;border-bottom:1px solid var(--border)" data-testid="reprice-new-option">${escHtml(o.text || o.label || '')}`;
      if (!o.chosen && (o.members || []).length) {
        html += `<div style="margin:4px 0 0 14px;display:flex;gap:14px;flex-wrap:wrap">` + o.members.map(m =>
          `<label style="display:flex;gap:5px;align-items:center;font-size:12px;cursor:pointer"><input type="radio" name="rp-${escHtml(o.key)}" value="${escHtml(m.key)}" onchange="repricePick('${escHtml(o.key)}', this.value)"> ${escHtml(m.label)}</label>`).join('') + `</div>`;
      }
      html += `</div>`;
    });
    html += `</div>`;
  }
  const dc = (v) => { const n = Number(v || 0); return `<span style="color:${n < 0 ? '#4ade80' : n > 0 ? '#ffb340' : 'var(--text-dim)'}">${n < 0 ? '−' : n > 0 ? '+' : ''}${fmt(Math.abs(n))}</span>`; };
  if (lines.length) {
    html += `<table style="width:100%;border-collapse:collapse;font-size:11px" data-testid="reprice-lines"><thead><tr style="color:var(--text-dim)">
      <th style="text-align:left;padding:3px 4px">Section</th><th style="text-align:left;padding:3px 4px">Line</th><th style="text-align:left;padding:3px 4px">Change</th>
      <th style="text-align:right;padding:3px 4px">Saved</th><th style="text-align:right;padding:3px 4px">Today</th><th style="text-align:right;padding:3px 4px">Difference</th></tr></thead><tbody>`;
    lines.forEach(ln => {
      const s = ln.saved, d = ln.today;
      const cell = v => v ? `${q(v.quantity)} × ${fmt(v.unit_price)} = ${fmt(v.line_cost)}` : '—';
      let name = escHtml(ln.material || '');
      if (ln.today_material) name += ` <span style="color:var(--text-dim)">→ ${escHtml(ln.today_material)}</span>`;
      html += `<tr data-kind="${escHtml(ln.kind)}" style="border-top:1px solid var(--border)"><td style="padding:3px 4px;color:var(--text-dim)">${escHtml(ln.category || '')}</td>
        <td style="padding:3px 4px">${name}</td><td style="padding:3px 4px">${escHtml(_REPRICE_KIND_LABEL[ln.kind] || ln.kind)}</td>
        <td style="padding:3px 4px;text-align:right;white-space:nowrap">${cell(s)}</td><td style="padding:3px 4px;text-align:right;white-space:nowrap">${cell(d)}</td>
        <td style="padding:3px 4px;text-align:right">${dc(ln.delta_cost)}</td></tr>`;
    });
    html += `</tbody></table>`;
  } else {
    html += `<div style="color:var(--text-dim);padding:6px 0" data-testid="reprice-no-lines">No line changes.</div>`;
  }
  if ((c.kept_saved_price || []).length) {
    html += `<div style="margin-top:8px;font-size:11px;color:var(--text-dim)">Material no longer in the list, keeps its saved price: ${c.kept_saved_price.map(escHtml).join(', ')}</div>`;
  }
  const secs = c.sections || [];
  if (secs.length) {
    html += `<div style="margin-top:12px;font-size:10px;letter-spacing:1px;text-transform:uppercase;color:var(--text-dim)">Per section</div>
      <table style="width:100%;border-collapse:collapse;font-size:11px" data-testid="reprice-sections">`;
    secs.forEach(s => {
      html += `<tr style="border-top:1px solid var(--border)"><td style="padding:3px 4px">${escHtml(s.category)}</td>
        <td style="padding:3px 4px;text-align:right">${fmt(s.saved_total)}</td><td style="padding:3px 4px;text-align:right">${fmt(s.today_total)}</td>
        <td style="padding:3px 4px;text-align:right">${dc(s.delta)}</td></tr>`;
    });
    html += `</table>`;
  }
  const sv = t.saved || {}, tv = t.today || {};
  html += `<div style="margin-top:12px;font-size:10px;letter-spacing:1px;text-transform:uppercase;color:var(--text-dim)">In total</div>
    <table style="width:100%;border-collapse:collapse;font-size:12px" data-testid="reprice-totals">
      <tr><td style="padding:3px 4px">Materials cost</td><td style="text-align:right">${fmt(sv.grand_total)}</td><td style="text-align:right">${fmt(tv.grand_total)}</td><td style="text-align:right" data-testid="reprice-delta-cost">${dc(t.delta_cost)}</td></tr>
      <tr><td style="padding:3px 4px">Total (selling)</td><td style="text-align:right">${fmt(sv.selling_price)}</td><td style="text-align:right">${fmt(tv.selling_price)}</td><td style="text-align:right" data-testid="reprice-delta-selling">${dc(t.delta_selling)}</td></tr>
      ${(discountKind && discountInput) ? `<tr><td style="padding:3px 4px">Net total</td><td style="text-align:right">${fmt(sv.net_total)}</td><td style="text-align:right">${fmt(tv.net_total)}</td><td style="text-align:right">${dc(t.delta_net)}</td></tr>` : ''}
    </table>`;
  return html;
}

function _repriceApplyAllowed(r) {
  const c = (r && r.comparison) || {};
  return !((c.blocked || []).length);
}

async function openRepriceModal(mode) {
  const modal = document.getElementById('modal-reprice');
  if (!modal) return;
  const body = document.getElementById('reprice-body');
  const title = document.getElementById('reprice-title');
  const applyBtn = document.getElementById('reprice-apply-btn');
  const blocked = document.getElementById('reprice-blocked');
  modal.dataset.mode = mode || 'view';
  if (title) title.textContent = mode === 'apply' ? 'Update to today’s prices' : 'What today’s prices would change';
  if (body) body.innerHTML = '<div style="padding:16px;text-align:center"><span class="spinner"></span></div>';
  if (applyBtn) applyBtn.disabled = true;
  if (blocked) blocked.textContent = '';
  modal.classList.remove('hidden');
  const r = await _frozenDriftCheck();
  if (!r) { if (body) body.innerHTML = '<div style="color:var(--red);padding:10px">Today’s prices could not be worked out. Close and try again.</div>'; return; }
  if (body) body.innerHTML = _renderRepriceBody(r, mode);
  const ok = _repriceApplyAllowed(r);
  if (applyBtn) applyBtn.disabled = !ok;
  if (blocked) blocked.textContent = ok ? '' : (r.comparison.blocked || []).join(' · ');
}

function repricePick(groupKey, memberKey) {
  _overlayPicks[groupKey] = memberKey;
  openRepriceModal(document.getElementById('modal-reprice')?.dataset.mode || 'view');
}

// Apply: today's template and prices, with the overlay; from here the quote saves as a NEW REVISION only.
async function applyReprice() {
  const r = _lastReprice;
  if (!r || !_repriceApplyAllowed(r)) return;
  const from = frozen ? frozen : _frozenReadOnlyMeta;
  if (!from) return;
  closeModal('modal-reprice');
  const tid = +(document.getElementById('trailer-select')?.value || 0);
  const newOptions = ((r.comparison || {}).new_options) || [];
  if (!repairMode) {
    _applyOptionState(_overlayState());
    _draftFlagStateTrailer = tid;
    try { saveBodyOptSel(); } catch (_) {}
  }
  repricedFrom = { recordId: from.recordId, quoteNumber: from.quoteNumber || editingQuoteNumber, savedAt: from.savedAt || null,
                   newOptions, repricedAt: new Date().toISOString() };
  frozen = null;
  _frozenReadOnly = false;
  _frozenReadOnlyMeta = null;
  _applyFrozenLock();
  _renderRepricedLine();
  if (repairMode) {
    renderRepairSurface();
    await runRepairCalc();
  } else {
    try { renderBodyOptions(bomData); } catch (_) {}
    refreshBomDisplay();
    await runCalc();
  }
  toast('Re-priced at today’s prices. Saving will create a new revision.', 'info');
}

function _renderRepricedLine() {
  const el = document.getElementById('edit-banner-balance');
  if (!el || !repricedFrom) return;
  const back = `<button type="button" class="btn btn-outline btn-sm" data-testid="repriced-back" style="font-size:11px;padding:2px 9px" onclick="cancelReprice()">Back to saved prices</button>`;
  el.innerHTML = `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span data-testid="repriced-line">Re-priced at today’s prices on ${escHtml(_fmtSavedAt(repricedFrom.repricedAt))} · saves as a new revision only</span>${back}</div>`;
}

// Back to the saved quote: the cheapest exact way is to re-open it.
function cancelReprice() {
  const rid = repricedFrom && repricedFrom.recordId;
  if (!rid) return;
  window.location.href = _skinnify(window.location.pathname) + '?edit=' + encodeURIComponent(rid);
}

// ── repairs ─────────────────────────────────────────────────────────────────
function _buildRepairPayload() {
  const scopeEl = document.getElementById('f-repair-scope');
  return {
    is_repair:       true,
    trailer_type_id: null,
    repair_type:     String(document.getElementById('f-repair-type').value || '').trim(),
    repair_scope:    String(scopeEl ? scopeEl.value : '').trim() || null,
    repair_lines:    repairLines.map(_fhWireLine),
    profit_margin:   +document.getElementById('f-margin').value || 0,
    // v1.47 Lane D (D8) — the quotation document's header fields, all per-quote.
    ...(_repairDocFields()),
    // v1.47 — the RATIO and the DISCOUNT must go to the server with the calc.
    // Without them the server returned ratio_amount 0 while renderSummary
    // computed the ratio client-side, so the repair rail printed "÷ RATIO
    // R 0,00" next to a summary reading "Ratio (55%) + R 110,90" — the same
    // repair, two different totals on one screen. The server is the single
    // source of truth for this money (it is the same margin/ratio/discount
    // functions a body costing uses), so it has to be told.
    ratio_value:     _repairRatio().value,
    ratio_label:     _repairRatio().label,
    discount_kind:   discountKind,
    discount_input:  discountKind ? discountInput : null,
    // v1.50 P3 — the vehicle block (body type + dims). Its own key, NEVER the
    // top-level trailer_type_id/dimensions: those must stay null/{} or the
    // server would treat this as a body costing.
    repair_vehicle:  _readRepairVehicle(),
    dimensions:      {},
  };
}

// Load trailer defaults then pre-select from URL param
let _calcTapingBlocks = [];
let _calcFloorPlates  = [];
let _calcCleats       = [];
window.addEventListener('DOMContentLoaded', async () => {
  // RT8 (RT7's Q5) — registered before the first await: a body the user picks while the loads below are still
  // running is theirs, and the last-session restore stands down.
  document.getElementById('trailer-select')?.addEventListener('change', () => { _userTouchedBody = true; });
  try {
    const trailers = await api('GET', '/api/trailers');
    trailers.forEach(t => { trailerDefaults[t.id] = t; });
  } catch(e) { /* non-fatal */ }

  try {
    _calcTapingBlocks = await api('GET', '/api/taping-blocks');
  } catch(e) { /* non-fatal */ }

  try {
    _calcFloorPlates = await api('GET', '/api/floor-plates');
  } catch(e) { /* non-fatal */ }

  try {
    _calcCleats = await api('GET', '/api/mounting-cleats');
  } catch(e) { /* non-fatal */ }

  await loadCustomers();
  // Customer-contacts WO — a user click on the customer list re-populates the
  // Attention picker (programmatic selections go through setCustomer instead).
  document.getElementById('cust-select')?.addEventListener('change', onCustomerChanged);
  // v1.52 — the "Capture for" list. Not awaited: an ?edit= below may hydrate the
  // choice first, and captureForUserId (not the <select>) carries it either way.
  loadCaptureForUsers();

  // v1.45 — resolve this user's validated-reference capabilities once, so the
  // mark action is shown only to someone who could actually use it.
  _vrefLoadCaps();

  window.addEventListener('beforeunload', saveLastSession);

  const params = new URLSearchParams(location.search);
  const editId = params.get('edit');
  const fromId = params.get('from');
  const tid = params.get('trailer');
  if (editId) {
    await editCalculation(editId);
  } else if (fromId) {
    await prefillCalculation(fromId);
  } else if (tid) {
    document.getElementById('trailer-select').value = tid;
    // WO v1.39.9 — the return trip from a permanent-price edit restores the
    // full in-progress costing (dims, selections, ratio, edit binding …)
    // instead of reloading the trailer defaults. Falls through to the normal
    // fresh load when there is no flagged return state for this trailer/user.
    if (!(await _restoreReturnState(tid))) {
      loadBOM();
      defaultNewRatio();            // WO v4.30 — new costing for a trailer: default ratio 55%
    }
  } else {
    await restoreLastSession();
    defaultNewRatio();              // WO v4.30 — new costing: default ratio 55% (kept only if none restored)
  }

  registerPageShortcuts({
    search: () => {
      const input = document.getElementById('cust-search');
      input?.focus();
      input?.select?.();
    },
    save: () => {
      if (!document.getElementById('approve-btn').disabled) approveCosting();
    },
    new: () => {
      // v1.39.8 — same skin-preserving navigation as cancelEdit (see there).
      window.location.href = _skinnify(window.location.pathname);
    },
  });

  ['f-length','f-width','f-height','f-floor-thick','f-panel-thick','f-insul-thick','f-axles','f-doors']
    .forEach(id => bindLiveCalcControl(id));
  bindLiveCalcControl('f-margin');
  bindLiveCalcControl('f-ratio', { events: ['change'] });
  bindEnterAdvance();   // v1.55 — Enter jumps to the next parameter
});

const VALIDATED_FIELDS = [
  { id: 'f-length',     errId: 'err-length',     label: 'Length',               min: 0.01 },
  { id: 'f-width',      errId: 'err-width',       label: 'Width',                min: 0.01 },
  { id: 'f-height',     errId: 'err-height',      label: 'Height',               min: 0.01 },
  { id: 'f-floor-thick',errId: 'err-floor-thick', label: 'Floor thickness',      min: 0.001 },
  { id: 'f-panel-thick',errId: 'err-panel-thick', label: 'Panel thickness',      min: 0.001 },
  { id: 'f-insul-thick',errId: 'err-insul-thick', label: 'Insulation thickness', min: 0.001 },
];

function validateDims() {
  let valid = true;
  VALIDATED_FIELDS.forEach(({ id, errId, label, min }) => {
    const el  = document.getElementById(id);
    const err = document.getElementById(errId);
    const val = parseFloat(el.value);
    const bad = isNaN(val) || val < min;
    el.classList.toggle('is-invalid', bad);
    if (err) {
      err.textContent = bad ? `${label} must be greater than 0` : '';
      err.classList.toggle('visible', bad);
    }
    if (bad) valid = false;
  });
  return valid;
}

function clearValidation() {
  VALIDATED_FIELDS.forEach(({ id, errId }) => {
    document.getElementById(id)?.classList.remove('is-invalid');
    const err = document.getElementById(errId);
    if (err) { err.textContent = ''; err.classList.remove('visible'); }
  });
}

function getDims() {
  return {
    length: +document.getElementById('f-length').value || 0,
    width:  +document.getElementById('f-width').value  || 0,
    height: +document.getElementById('f-height').value || 0,
    floor_thickness:      +document.getElementById('f-floor-thick').value  || 0,
    panel_thickness:      +document.getElementById('f-panel-thick').value  || 0,
    insulation_thickness: +document.getElementById('f-insul-thick').value  || 0,
    num_axles: +document.getElementById('f-axles').value || 2,
    num_doors: +document.getElementById('f-doors').value || 2,
  };
}

// v1.47 (Nadie 17 Aug) — updateGeo() and the #geo-summary footer strip it fed are removed
// (unused by ICB). It was display-only: nothing read wallA/roofA/floorA/frontA, and the
// geometry the FORMULAS use is computed server-side in formula_engine.py.

function updateTopbarTitle(bodyName) {
  const el = document.getElementById('topbar-title');
  if (!el) return;
  const def = el.dataset.default || el.textContent;
  if (bodyName) {
    // v1.44 R6 — the banner carries the ENTERED length live: "NAME (7.5 m)".
    // bodyName is remembered so the f-length input listener can re-render.
    el.dataset.bodyName = bodyName;
    const len = parseFloat(document.getElementById('f-length')?.value);
    // v1.47 — a REPAIRS costing has no body and no length, so the banner must not
    // append the (stale) length still sitting in the now-hidden dimension input.
    const lenTxt = (!repairMode && !isNaN(len) && len > 0)
      ? ` (${Math.round(len * 10) / 10} m)` : '';
    // RT3 — the selected body's family chip beside its name (the family name always travels with the colour)
    const famChip = (!repairMode && window.BodyFamily)
      ? BodyFamily.selectedChip(document.getElementById('trailer-select')) : '';
    el.innerHTML = `Now costing body type : <span style="color:#f0a500;font-weight:800;font-size:14px;letter-spacing:.5px">${escHtml(bodyName + lenTxt)}</span>`
      + (famChip ? ` ${famChip}` : '');
  } else {
    delete el.dataset.bodyName;
    el.textContent = def;
  }
}

async function loadBOM(options = {}) {
  const preserveInputs = !!options.preserveInputs;
  const sel = document.getElementById('trailer-select');
  const tid = sel.value;
  const area = document.getElementById('bom-area');
  const counter = document.getElementById('bom-count');
  // v1.47 — REPAIRS is a MODE, not a body type: there is no BOM to load. Hand
  // over to the repair surface before any of the trailer machinery runs.
  if (window.BodyFamily) BodyFamily.refresh(sel);   // RT3 — the closed box's family bar + tooltip
  if (tid === 'repair') { enterRepairMode(); return; }
  if (repairMode) exitRepairMode();
  updateTopbarTitle(tid ? sel.selectedOptions[0]?.text : null);
  if (!tid) {
    area.innerHTML = '<div style="color:var(--text-dim);font-size:13px;padding:20px 0;text-align:center">Select a body type</div>';
    counter.textContent = '';
    bomData = [];
    clearOverrideSession();
    const bos = document.getElementById('body-options-section');
    if (bos) bos.style.display = 'none';
    return;
  }
  // Remember the focused trailer so the Body Templates page can auto-select it
  try { sessionStorage.setItem('focusedTrailerId', String(tid)); } catch(_) {}
  // Clear overrides and body option selections when the user picks a different trailer
  if (!preserveInputs) {
    // v1.46.1 — a fresh body type abandons the costing that was last saved in
    // this session. Keeping lastRecordId alive across the switch let "Mark as
    // validated reference" attach a reference to a costing the user had
    // navigated away from — onto the WRONG body type, where its dropdown then
    // never appeared. (Print / Full Report read the same id and were equally
    // wrong to keep it.)
    lastRecordId = null;
    _resetSavedOnce();   // v1.49 rule 2 - a fresh costing may be saved
    priceOverrides = {};
    qtyOverrides = {};   // RT13 — a different body has different lines
    bodyOptionSelections = {};
    drdSrdEnabled = {};
    // RT2 R6 — a fresh costing opens on its BODY's default grade (Body
    // Templates), never on a grade this browser remembers.
    insulationFoam = _bodyDefaultFoam(tid);
    _resetQuoteVars(tid);          // RT2 — a fresh costing starts from the template's thicknesses
    editBodyVarOverrides = null;   // pinned thicknesses only apply within an edit
    editReplay = null;             // replay state only applies within an edit
    // RT8 — a different body cannot be priced from the saved lines: frozen / re-priced mode ends here. The edit
    // binding itself stays, as v1.46.1 left it (Save still asks about the record; the server decides what it takes).
    frozen = null; repricedFrom = null; _frozenReadOnly = false; _frozenReadOnlyMeta = null;
    _applyFrozenLock();
    const _bal = document.getElementById('edit-banner-balance');
    if (_bal) _bal.innerHTML = '';
    discountKind = null; discountInput = 0;   // discount is per-costing, reset on a fresh trailer
    // Force the next renderBodyOptionsTree call to re-seed from
    // cfg_user_state_<tid>, since we just cleared bodyOptionSelections.
    _cfgStateSeededForTrailer = null;
    // Force re-seed of settings-page draft flags on next renderBodyOptionsFromDraft call.
    _draftFlagStateTrailer = null;
    draftCategoryRadioState = {};
    draftMasterlessCatState = {};
    draftFolderState = {};
    // v2 trailers: skip localStorage restore so the costing page always starts
    // from the configurator's defaults. The user is auditing the configurator
    // against the legacy Excel sheet — stale prior selections would corrupt the
    // test. Manual toggles within the session still work; they just don't survive
    // reloads while v2 is on.
    const _isV2 = !!(trailerDefaults[+tid] && trailerDefaults[+tid].configurator_v2);
    if (!_isV2) {
      loadBodyOptSel(tid);
      loadDrdSrdEnabled(tid);
    }
  }

  // Apply default dimensions and markup from the trailer's saved values
  const t = trailerDefaults[+tid];
  if (t && !preserveInputs) {
    if (t.default_length    != null) document.getElementById('f-length').value = t.default_length;
    if (t.default_width     != null) document.getElementById('f-width').value  = t.default_width;
    if (t.default_height    != null) document.getElementById('f-height').value = t.default_height;
    if (t.markup_percentage != null && t.markup_percentage > 0)
      document.getElementById('f-margin').value = (t.markup_percentage * 100).toFixed(1);
    // v1.44 R6 — the banner rendered before the default length landed;
    // programmatic .value writes fire no input event, so refresh it here.
    updateTopbarTitle(sel.selectedOptions[0]?.text);
  }

  area.innerHTML = '<div style="padding:20px;text-align:center"><span class="spinner"></span></div>';
  try {
    bomData = await api('GET', `/api/trailers/${tid}/bom`);
    // RT2 — the template rows just fetched carry the Body Template's defaults; the
    // SAME quote reloading its BOM puts its own thicknesses back on them. Any other
    // reload (a different body, or a saved costing opening) starts a fresh overlay.
    if (preserveInputs && quoteVarTrailer === String(tid)) _reapplyQuoteVars();
    else if (preserveInputs) _resetQuoteVars(tid);
    // Restore any temp overrides saved before a permanent-edit navigation
    const restoredCount = restoreOverridesFromSession(tid);
    if (restoredCount) toast(`${restoredCount} temporary price override${restoredCount !== 1 ? 's' : ''} restored`, 'info');
    // Seed DRD/SRD toggles from Excel defaults when no localStorage state exists
    _seedDrdSrdFromDefaults(bomData);
    // v2 trailers: also fetch the configurator's tree shape so the body-options
    // panel can render as the same nested tree the user sees in the admin
    // configurator. Non-fatal if it errors (we fall back to the flat panel).
    const _v2 = !!(trailerDefaults[+tid] && trailerDefaults[+tid].configurator_v2);
    if (_v2) {
      try { configuratorTree = await api('GET', `/api/configurator/trailers/${tid}/tree`); }
      catch(_) { configuratorTree = null; }
    } else {
      configuratorTree = null;
    }
    // Load the server-persisted configurator draft (settings-page tree) so the
    // body-options panel reflects the saved config on any browser/device.
    try {
      const _d = await api('GET', `/api/configurator/trailers/${tid}/draft`);
      _serverDraftCache[tid] = (_d && _d.draft) || null;
    } catch(_) { _serverDraftCache[tid] = undefined; }
    renderBodyOptions(bomData);
    // v1.44.1 — enforce the rear-door invariant on load (see the function's
    // header comment). Runs after renderBodyOptions so bodyOptionSelections is
    // fully seeded for flat AND v2 bodies; it heals THIS quote's overlay, which
    // the debounced auto-calc sends (RT2 — never the template). Re-render when a
    // heal actually changed values so the (0.000 m) spans show immediately.
    // (Panel pairs need no equivalent here — _enforceInsulationInvariant
    // already aligns them inside every renderBodyOptions pass.)
    if (await _zeroInactiveRearDoorInsulation()) renderBodyOptions(bomData);
    refreshBomDisplay();
    // v1.45 — the paired references dropdown follows the selected body type.
    // A plain body-type switch also drops any "loaded from reference" note.
    if (!preserveInputs) {
      const _n = document.getElementById('vref-recalled-note');
      if (_n) _n.textContent = '';
    }
    refreshValidatedReferences();
    scheduleCalc();  // auto-calculate once BOM is loaded
  } catch(e) {
    area.innerHTML = `<div style="color:var(--red);padding:20px">${e.message}</div>`;
  }
}

// ── BOM sort mode ─────────────────────────────────────────────────────────
const BOM_SORT_KEY = 'bom_sort_mode';
function getBomSortMode() {
  return localStorage.getItem(BOM_SORT_KEY) || 'sheet';
}
function sortedGroupEntries(groups, firstIdx, itemNameKey) {
  const mode = getBomSortMode();
  const entries = Object.entries(groups);
  if (mode === 'alpha') {
    entries.sort((a, b) => a[0].localeCompare(b[0]));
    const key = itemNameKey || 'material_name';
    entries.forEach(([, its]) => {
      its.sort((a, b) => String(a[key] || '').localeCompare(String(b[key] || '')));
    });
  } else {
    // Sheet-upload order: sections ordered by the lowest sort_order they contain,
    // items ordered by their own sort_order within the section.
    entries.sort((a, b) => (firstIdx[a[0]] ?? 0) - (firstIdx[b[0]] ?? 0));
    entries.forEach(([, its]) => {
      its.sort((a, b) => (a.__sortOrder ?? 0) - (b.__sortOrder ?? 0));
    });
  }
  return entries;
}
function onBomSortChange() {
  const mode = document.getElementById('bom-sort-mode').value;
  localStorage.setItem(BOM_SORT_KEY, mode);
  if (bomData && bomData.length) refreshBomDisplay();
  scheduleCalc();  // re-render the post-calc table too
}

/** Render BOM panel with currently-selected body options merged in, and update item count. */
function refreshBomDisplay() {
  const visible = getBomWithSelectedOptions(bomData);
  const counter = document.getElementById('bom-count');
  if (counter) counter.textContent = `${visible.length} items`;
  renderBOM(visible);
}
// Initialise control from localStorage once DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  const sel = document.getElementById('bom-sort-mode');
  if (sel) sel.value = getBomSortMode();
});

// ── Configuration panel resize handle ───────────────────────────────────────
// Mirrors the configurator's drag-to-resize behaviour: drag the right edge of
// the .calc-panel--config column to widen or narrow it; width persists in
// localStorage so the user's choice survives reloads.
const _CALC_CFG_W_KEY = 'calc_cfg_w';
function _applyCalcCfgWidth(px) {
  const shell = document.querySelector('.calc-shell');
  if (!shell) return;
  const clamped = Math.max(240, Math.min(720, px));
  shell.style.gridTemplateColumns = `${clamped}px 1fr 300px`;
}
document.addEventListener('DOMContentLoaded', () => {
  const shell = document.querySelector('.calc-shell');
  const cfg = document.querySelector('.calc-panel--config');
  if (!shell || !cfg) return;
  try {
    const saved = parseFloat(localStorage.getItem(_CALC_CFG_W_KEY));
    if (Number.isFinite(saved) && saved >= 240) _applyCalcCfgWidth(saved);
  } catch(_) {}
  // Inject the handle as a thin vertical strip on the config panel's right
  // edge. Absolute-positioned so it doesn't affect existing layout.
  const handle = document.createElement('div');
  handle.setAttribute('aria-label', 'Resize configuration panel');
  handle.style.cssText = 'position:absolute;top:0;right:-6px;bottom:0;width:12px;cursor:col-resize;z-index:5';
  // Visible 2px slot in the middle of the wider hit area
  const slot = document.createElement('div');
  slot.style.cssText = 'position:absolute;top:0;bottom:0;left:5px;width:2px;background:var(--border);transition:background .1s';
  handle.appendChild(slot);
  cfg.style.position = cfg.style.position || 'relative';
  cfg.appendChild(handle);
  handle.addEventListener('mouseenter', () => slot.style.background = 'var(--blue)');
  handle.addEventListener('mouseleave', () => { if (!handle.classList.contains('dragging')) slot.style.background = 'var(--border)'; });
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    handle.classList.add('dragging');
    slot.style.background = 'var(--blue)';
    document.body.style.cursor = 'col-resize';
    const startX = e.clientX;
    const startW = cfg.getBoundingClientRect().width;
    const onMove = (ev) => {
      _applyCalcCfgWidth(startW + (ev.clientX - startX));
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      handle.classList.remove('dragging');
      slot.style.background = 'var(--border)';
      const w = cfg.getBoundingClientRect().width;
      try { localStorage.setItem(_CALC_CFG_W_KEY, String(Math.round(w))); } catch(_) {}
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
});

function renderBOM(items) {
  const area = document.getElementById('bom-area');
  if (!items.length) {
    area.innerHTML = '<div style="color:var(--text-dim);font-size:13px;padding:20px 0;text-align:center">No BOM items — add items in Admin → Trailer Templates</div>';
    return;
  }

  // Group by category
  const groups = {};
  const firstIdx = {};  // first appearance order per category (for sheet-order sort)
  items.forEach((it, i) => {
    const cat = it.category || 'Uncategorised';
    it.__sortOrder = (it.sort_order != null ? it.sort_order : i);
    if (!groups[cat]) { groups[cat] = []; firstIdx[cat] = it.__sortOrder; }
    else if (it.__sortOrder < firstIdx[cat]) firstIdx[cat] = it.__sortOrder;
    groups[cat].push(it);
  });
  const sortedEntries = sortedGroupEntries(groups, firstIdx);

  const preState = JSON.parse(localStorage.getItem(_bomCollapseKey()) || '{}');
  let html = '';
  let gIdx = 0;
  for (const [cat, its] of sortedEntries) {
    const gid       = 'pg' + gIdx++;
    const collapsed = !!preState[gid];
    const fc = { skin: 0, tape: 0, floor: 0, cleat: 0 };
    its.forEach(it => {
      if (it.skin_formula_id)   fc.skin++;
      if (it.taping_block_id)   fc.tape++;
      if (it.floor_plate_id)    fc.floor++;
      if (it.mounting_cleat_id) fc.cleat++;
    });
    const fdot = (color, label, n) => n > 0
      ? `<span title="${n} ${label} ${n===1?'item':'items'} in this section"
          style="display:inline-block;width:8px;height:8px;border-radius:50%;
            background:${color};margin-left:4px;vertical-align:middle"></span>` : '';
    const formulaDots = fdot('#58a6ff', 'skin formula', fc.skin)
                      + fdot('#f0a500', 'taping block', fc.tape)
                      + fdot('#3d9970', 'floor plate', fc.floor)
                      + fdot('#4a90d9', 'mounting cleat', fc.cleat);
    html += `<div class="parts-group">
      <div class="parts-group-title" onclick="toggleGroup(this,'${gid}')" title="Click to collapse / expand">
        <span class="grp-chevron">${collapsed ? '▶' : '▼'}</span> ${catTagPlain(cat)} ${cat}${formulaDots}
        <span style="margin-left:auto;color:var(--text-dim)">${its.length}</span>
      </div>
      <div class="parts-group-body"${collapsed ? ' style="display:none"' : ''}>`;
    its.forEach(it => {
      const mid          = it.material_id ?? '';
      const bid          = it.id ?? '';
      const ov           = priceOverrides[String(bid)];
      const outdatedLabel = !ov ? outdatedUpdateLabel(it.last_updated) : null;
      const recentLabel  = !ov ? recentUpdateLabel(it.last_updated) : null;
      const displayPrice = ov ? ov.newPrice : it.price;
      const priceClass   = ov ? 'price-override-cell' : (outdatedLabel ? 'price-outdated-cell' : (recentLabel ? 'price-recent-cell' : ''));
      const ovTooltip    = ov && ov.reason ? `Reason: ${ov.reason}` : (ov ? 'Quote-only price override' : null);
      const tooltipText  = ovTooltip || outdatedLabel || recentLabel;
      const tooltip      = _priceTipAttrs(tooltipText);
      const badge        = ov ? '<span class="override-badge">*</span>' : '';
      const updBadge     = importUpdatedBadge(it.price_updated_at);
      html += `<div class="assembly-item" data-id="${bid}"
          data-bom-id="${bid}"
          data-material-id="${mid}"
          data-material-name="${escHtml(it.material_name)}"
          data-price="${it.price}">
        <div class="assembly-row">
          <div>
            <div class="assembly-name">${escHtml(it.material_name)}${updBadge}</div>
            <div class="assembly-cat">${it.unit} · ${it.formula}</div>
          </div>
          <div style="text-align:right;min-width:90px">
            <div class="assembly-qty ${priceClass}"${tooltip} style="font-size:11px">@ ${fmt(displayPrice)}${badge}</div>
            <div class="assembly-qty" style="font-size:11px;color:var(--text-dim)">formula-based</div>
          </div>
        </div>
      </div>`;
    });
    html += `</div></div>`;
  }
  area.innerHTML = html;
  const lbl2 = document.getElementById('bom-collapse-lbl');
  if (lbl2) lbl2.style.display = 'flex';
  const sortLbl = document.getElementById('bom-sort-lbl');
  if (sortLbl) sortLbl.style.display = 'inline-flex';
  _showTipsToggle();
}

// ── Body Options ──────────────────────────────────────────────────────────────

/** Returns items visible given the current body-option selections.
 *  DRD/SRD gating is controlled by the master drdSrdEnabled toggle, not by radio state.
 *  Rules:
 *  1. Body-option items: always hidden (shown in the Body Options panel instead).
 *  2. Section items with body_option_linked:
 *       - linked to a DRD/SRD group name (e.g. "DRD")  → shown when that group's toggle is ON
 *       - linked to a specific variant (e.g. "DRD EPS") → shown when that variant's radio is selected AND the group toggle is ON
 *  3. Items in DRD/SRD sections with no explicit link → shown when that group's toggle is ON.
 *  4. All other section items: always shown.
 */
function getBomWithSelectedOptions(items) {
  // When configurator_v2 is on, the configurator's gating rules (section
  // ownership via body_option_master_id, per-item bom_conditions, archived_at)
  // are authoritative — the legacy DRD/SRD prefix filter and per-row
  // body_option_linked filter below would double-filter and hide items the
  // configurator says should appear. Skip ALL legacy filtering in v2.
  const tidVal = document.getElementById('trailer-select')?.value;
  const trailerInfo = tidVal ? trailerDefaults[+tidVal] : null;
  const useV2 = !!(trailerInfo && trailerInfo.configurator_v2);

  if (useV2) {
    // v2: only filter out body-option master rows themselves (those still live
    // in the Body Options panel, not the BOM). Everything else passes here;
    // the server's _build_bom_items handles the real gating during /api/calculate.
    return items.filter(it => !it.is_body_option);
  }

  // Only count radio selections from groups whose master toggle is ON
  const selectedNames = new Set();
  items.forEach(it => {
    if (it.is_body_option && bodyOptionSelections[String(it.id)]) {
      const grp = it.body_option_group;
      if (_DRDSR_TOGGLE_GROUPS.includes(grp) && !drdSrdEnabled[grp]) return;
      selectedNames.add(it.material_name);
    }
  });

  return items.filter(it => {
    if (it.is_body_option) return false;

    // Section-level DRD/SRD pre-filter (runs BEFORE per-line gates):
    // when a row lives in a "DRD …" or "SRD …" section, the section's
    // master toggle must be ON regardless of any per-line
    // body_option_linked. Otherwise an SRD-section line gated by a
    // shared option (e.g. BAKERY BODY) would leak into the BOM when DRD
    // is selected — the workbook semantics require BOTH section-master
    // AND per-line gates to be true.
    if (it.bom_section) {
      const s = it.bom_section.toUpperCase();
      for (const grp of _DRDSR_TOGGLE_GROUPS) {
        if (s.startsWith(grp) && !drdSrdEnabled[grp]) return false;
      }
    }

    if (it.body_option_linked) {
      // Group-level link (e.g. "DRD"): show when toggle is ON
      if (_DRDSR_TOGGLE_GROUPS.includes(it.body_option_linked))
        return !!drdSrdEnabled[it.body_option_linked];
      // Variant-level link (e.g. "DRD EPS"): show when that radio is selected (toggle already gates selectedNames)
      return selectedNames.has(it.body_option_linked);
    }
    // Implicit gate: items in DRD/SRD sections without an explicit link
    // (also covered by the pre-filter above, but kept for clarity)
    if (it.bom_section) {
      const s = it.bom_section.toUpperCase();
      for (const grp of _DRDSR_TOGGLE_GROUPS) {
        if (s.startsWith(grp)) return !!drdSrdEnabled[grp];
      }
    }
    return true;
  });
}

// ── v2 tree-shaped body options panel ────────────────────────────────────────
// Persisted collapse state per trailer so the user's open/closed pattern
// survives reloads. Keyed by trailer id + node path string.
function _bomTreeCollapseKey(tid) { return `body_opt_tree_collapse_${tid}`; }
function _loadTreeCollapsed(tid) {
  try {
    const raw = localStorage.getItem(_bomTreeCollapseKey(tid));
    if (!raw) return null;  // null = unseen (collapse-all default)
    return new Set(JSON.parse(raw));
  } catch(_) { return null; }
}
function _saveTreeCollapsed(tid, set) {
  try { localStorage.setItem(_bomTreeCollapseKey(tid), JSON.stringify([...set])); } catch(_) {}
}

function _treeMasterIdFromOpt(opt) {
  const m = /^(?:opt-m|flag-m)(\d+)$/.exec(opt.id || '');
  return m ? parseInt(m[1], 10) : null;
}

// Map a tree-node master id back to the costing bomData row (so we can read
// price, formula, and read/write bodyOptionSelections by bom_id).
function _bomRowForMaster(masterId) {
  if (masterId == null) return null;
  return bomData.find(r => r.id === masterId && r.is_body_option);
}

// ── Settings-page draft body-options panel ───────────────────────────────────
// Reads the visual body configurator's localStorage draft and renders the full
// draft tree (folders + categories + flags) as the body-options panel.
// Categories inside radio/tickbox folders become radio buttons or checkboxes
// linked to bodyOptionSelections (master IDs). Flags become flag-name–keyed
// checkboxes linked to draftFlagState. Only used for v2 trailers with a draft.

// Server-persisted configurator drafts, fetched per trailer in loadBOM and
// cached here. The server is the source of truth; localStorage is only a
// fallback (transient fetch failure, or pre-migration data).
let _serverDraftCache = {};

function _readSettingsDraft(tid) {
  const cached = _serverDraftCache[tid];
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(`visual-body-configurator-ui:${tid}`);
    return raw ? JSON.parse(raw) : null;
  } catch(_) { return null; }
}

function _saveDraftFlagState(tid) {
  try {
    localStorage.setItem(`cfg_user_state_${tid}`,
      JSON.stringify({ flags: draftFlagState, flagVars: draftFlagVars, choice: {} }));
  } catch(_) {}
}

// v1.53 — the set of {TOKEN} names referenced by THIS body's formulas,
// uppercased (the engine's variable lookup is case-insensitive). A name-only
// flag gets its thickness affordance exactly when its name is in this set.
function _wiredFlagVarNames(rows) {
  const out = new Set();
  (rows || []).forEach(r => {
    const f = String((r && r.formula) || '');
    if (f.indexOf('{') < 0) return;
    for (const m of f.matchAll(/\{([^{}]+)\}/g)) out.add(m[1].trim().toUpperCase());
  });
  return out;
}

// Renders the settings-page draft tree into the body-options panel.
// Mirrors the Explorer hierarchy 1:1 — folders are headers (with optional toggle
// when folderMode != 'container'); categories with selectionMode='radio'/'tickbox'
// render as radio/checkbox inputs; flags with flagMode='radio'/'tickbox' likewise.
// Radio grouping: siblings that share the same parent AND the same mode form one group.
// Returns true if anything was rendered; false to fall back to legacy tree render.
function renderBodyOptionsFromDraft(draft, tid) {
  const section = document.getElementById('body-options-section');
  const list    = document.getElementById('body-options-list');
  if (!section || !list || !draft || !draft.rootIds || !draft.rootIds.length) return false;

  const nodes = draft.nodes || {};
  const hasContent = Object.values(nodes).some(n => n && (n.type === 'folder' || n.type === 'flag' || n.type === 'category'));
  if (!hasContent) return false;

  // Lookup: material_name.toUpperCase() → array of BOM master row ids.
  // A trailer can have multiple body_option masters with the same name (e.g. one in
  // the BODY OPTIONS group and another that owns the matching section). Toggling the
  // radio must flip ALL of them together so v2 section-ownership gating sees the
  // section's actual owner as selected.
  const masterIdsByName = {};
  bomData.forEach(r => {
    if (!r.is_body_option) return;
    const k = (r.material_name || '').toUpperCase();
    if (!masterIdsByName[k]) masterIdsByName[k] = [];
    masterIdsByName[k].push(r.id);
  });

  // Rename-safe lookup: SECTION_NAME.toUpperCase() → array of owner master row ids.
  // The settings-page draft stores categories by their SECTION name (sourceCategoryKey).
  // If the admin later renames the underlying MATERIAL, masterIdsByName[section_name]
  // misses (because the masters now carry the new material name). This lookup keys
  // off the section's own name and resolves to whichever master(s) own the section
  // via body_option_master_id — ID-based, so a material rename does not break it.
  const masterIdsBySectionName = {};
  if (configuratorTree && configuratorTree.groups) {
    const visitOption = (opt) => {
      // opt.id is like "opt-m1234" — the trailing id is the owning master row id.
      const m = /^opt-m(\d+)$/.exec(opt.id || '');
      const ownerId = m ? Number(m[1]) : null;
      (opt.sections || []).forEach(s => {
        const k = (s.name || '').toUpperCase();
        if (!k || ownerId == null) return;
        if (!masterIdsBySectionName[k]) masterIdsBySectionName[k] = [];
        if (!masterIdsBySectionName[k].includes(ownerId)) masterIdsBySectionName[k].push(ownerId);
      });
      (opt.linkedFlagGroups || []).forEach(fg => (fg.options || []).forEach(visitOption));
    };
    configuratorTree.groups.forEach(g => {
      (g.options || []).forEach(visitOption);
      // Group-level sections too (always-include and similar).
      (g.sections || []).forEach(s => {
        const k = (s.name || '').toUpperCase();
        // For group-level sections, the section may still have an owning master id
        // stored as bodyOptionMasterId.
        const ownerId = s.bodyOptionMasterId != null ? Number(s.bodyOptionMasterId) : null;
        if (!k || ownerId == null) return;
        if (!masterIdsBySectionName[k]) masterIdsBySectionName[k] = [];
        if (!masterIdsBySectionName[k].includes(ownerId)) masterIdsBySectionName[k].push(ownerId);
      });
    });
  }

  // Combined lookup for category nodes. Prefer the section-name path (rename-safe)
  // and fall back to material-name matching for trailers without a configurator
  // tree (or sections that have no owning master).
  function midsForCategory(node) {
    const key = (node.sourceCategoryKey || '').toUpperCase();
    if (!key) return [];
    const bySection = masterIdsBySectionName[key] || [];
    const byMaterial = masterIdsByName[key] || [];
    // Union, deduped. ID-keyed master rows from either source are equally valid —
    // we toggle them all in lockstep.
    const merged = [];
    [...bySection, ...byMaterial].forEach(id => { if (!merged.includes(id)) merged.push(id); });
    return merged;
  }

  // Helper: group siblings by parent+mode for radio constraint.
  function radioSiblings(node, modeField, modeValue) {
    const pid = node.parentId || null;
    return Object.values(nodes).filter(n =>
      n && n.type === node.type &&
      (n.parentId || null) === pid &&
      (n[modeField] || (modeField === 'flagMode' ? 'tickbox' : 'container')) === modeValue
    );
  }

  // Resolve a flag node's bound master row IDs. Identity is by ID (flagBindingId)
  // first — the admin-picked link can't drift when names are renamed. The flag
  // toggles ONLY its bound master, never any same-named siblings: those (e.g.
  // section-owner masters) are controlled by the category radio separately, so
  // the flag can mark a per-item condition off without dropping the whole section.
  function midsForFlag(node) {
    if (!node) return [];
    if (node.flagBindingId) {
      const seedRow = bomData.find(r => r.id === Number(node.flagBindingId));
      if (seedRow) return [seedRow.id];
      // v1.53.1 — STALE binding (the bound row was deleted/re-imported): heal
      // by name below instead of rendering unbound. Unbound, a master-named
      // flag has no thickness affordance at all once master names are kept
      // out of the draft-flag channel (_masterBodyVarNameSet).
    }
    // No (live) ID — fall back to the first master matching the bound name (or label).
    const nm = (node.flagBindingName || node.label || '').toUpperCase();
    const arr = masterIdsByName[nm];
    return arr && arr.length ? [arr[0]] : [];
  }

  // Helper: get all master IDs for a category node. Routes through midsForCategory,
  // which prefers the section-name → owner-master path (rename-safe) and falls back
  // to material-name matching.
  const midsFor = (n) => midsForCategory(n);

  // Returns all BOM master IDs reachable under a folder node (recursively).
  // Used to zero-out selections when a radio/tickbox folder is turned off.
  function _folderDescendantMids(nodeId) {
    const result = [];
    function walk(id) {
      const n = nodes[id];
      if (!n) return;
      if (n.type === 'category') midsForCategory(n).forEach(m => result.push(m));
      if (n.type === 'flag')     midsForFlag(n).forEach(m => result.push(m));
      (n.childIds || []).forEach(walk);
    }
    (nodes[nodeId]?.childIds || []).forEach(walk);
    return result;
  }

  // Re-seeds bodyOptionSelections / draftFlagState for every descendant of a
  // folder that just turned ON, using each node's draft-saved default values.
  // Also enforces radio constraint within any radio category groups in the branch.
  // Called when a radio/tickbox folder becomes active so BOM sections reappear.
  function _restoreFolderBranch(nodeId) {
    function walk(id) {
      const n = nodes[id];
      if (!n) return;
      if (n.type === 'folder') {
        // Recurse into sub-folders only if they are container OR currently on.
        const subMode = n.folderMode || 'container';
        if (subMode === 'container' || !!draftFolderState[n.id]) {
          (n.childIds || []).forEach(walk);
        }
        return;
      }
      if (n.type === 'category') {
        const mids = midsForCategory(n);
        if (mids.length) {
          // Default all category masters to ON when restoring an activated folder.
          // The radio-constraint pass below enforces mutex within radio groups.
          mids.forEach(m => { bodyOptionSelections[String(m)] = true; });
        }
      } else if (n.type === 'flag') {
        const mids = midsForFlag(n);
        if (mids.length) {
          mids.forEach(m => { bodyOptionSelections[String(m)] = Number(n.flagValue) === 1; });
        } else {
          const name = n.flagBindingName || n.label || '';
          draftFlagState[name] = Number(n.flagValue) === 1;
        }
      }
      (n.childIds || []).forEach(walk);
    }
    (nodes[nodeId]?.childIds || []).forEach(walk);

    // Enforce radio constraint for any radio category groups inside this branch.
    const radioGroups = new Map();
    function collectRadio(id) {
      const n = nodes[id];
      if (!n || n.type === 'folder') return;
      if (n.type === 'category' && (n.selectionMode || 'container') === 'radio') {
        const pid = String(n.parentId || 'root');
        if (!radioGroups.has(pid)) radioGroups.set(pid, []);
        radioGroups.get(pid).push(n);
      }
      (n.childIds || []).forEach(collectRadio);
    }
    (nodes[nodeId]?.childIds || []).forEach(collectRadio);
    radioGroups.forEach(group => {
      let onIdx = group.findIndex(n => midsForCategory(n).some(m => bodyOptionSelections[String(m)]));
      if (onIdx < 0) onIdx = group.findIndex(n => Number(n.selectionValue) === 1);
      if (onIdx < 0) onIdx = 0;
      group.forEach((n, i) => {
        const v = (i === onIdx);
        midsForCategory(n).forEach(m => { bodyOptionSelections[String(m)] = v; });
      });
      const sel = group[onIdx];
      if (sel?.sourceCategoryKey) draftCategoryRadioState[String(sel.parentId || 'root')] = sel.sourceCategoryKey;
    });
  }

  // Syncs drdSrdEnabled for each legacy DRD/SRD group from the current draft
  // folder + category state. Bridges the folder radio UI to the hard BOM gate
  // in runCalc/filterItems that checks drdSrdEnabled['DRD'] / ['SRD'].
  // Must be called after any folder toggle or DRD/SRD category change.
  function _syncDrdSrdFromDraft() {
    _DRDSR_TOGGLE_GROUPS.forEach(grp => {
      const matchingCats = Object.values(nodes).filter(n =>
        n && n.type === 'category' &&
        (n.sourceCategoryKey || '').toUpperCase() === grp
      );
      if (!matchingCats.length) return; // group not present in this draft — leave untouched

      const enabled = matchingCats.some(cat => {
        // Walk ancestor chain — if any selectable folder is OFF, this branch is dead.
        let pid = cat.parentId;
        while (pid) {
          const par = nodes[pid];
          if (!par) break;
          if (par.type === 'folder') {
            const m = par.folderMode || 'container';
            if ((m === 'radio' || m === 'tickbox') && !draftFolderState[par.id]) return false;
          }
          pid = par.parentId;
        }
        // Category is reachable through active folders — the group IS enabled.
        // We do NOT check bodyOptionSelections: the folder being active is the
        // sole gate for DRD/SRD sections; individual category selection is secondary.
        return true;
      });

      drdSrdEnabled[grp] = enabled;
    });
  }

  // Sync the DRD/SRD gate, and when the active rear door actually changed,
  // carry the rear-door insulation thickness onto the chosen door (zeroing the
  // other) so the {SRD …} formulas deduct correctly and the both-zero warning
  // doesn't fire on the freshly-selected door. Awaited by the v2 configurator
  // handlers so the PUT lands before the recalc.
  async function _syncDoorAndCarry(clickedDoor) {
    const _prevDoor = _DRDSR_TOGGLE_GROUPS.find(g => drdSrdEnabled[g]);
    _syncDrdSrdFromDraft();
    // Newly-active rear door: prefer an explicitly-clicked DRD/SRD selector
    // (category-radio bodies keep BOTH gates enabled, so the gate never flips),
    // else the gate that just turned on (folder-gated bodies).
    const _gate = _DRDSR_TOGGLE_GROUPS.find(g => drdSrdEnabled[g]);
    const newDoor = clickedDoor || (_gate && _gate !== _prevDoor ? _gate : null);
    if (newDoor) {
      const oldDoor = newDoor === 'DRD' ? 'SRD' : 'DRD';
      await _carryRearDoorThickness(newDoor, oldDoor);
      // Handlers toggle visibility without re-rendering, so refresh the panel to
      // show the carried thickness, EPS/PU selection + clear the warning.
      renderBodyOptions(bomData);
    }
  }

  // Seed state once per trailer load.
  if (_draftFlagStateTrailer !== tid) {
    _draftFlagStateTrailer = tid;

    // 1) Seed draftFlagState (only for flags WITHOUT a master binding) from draft flagValue.
    //    Bound flags flow through bodyOptionSelections (see step 6) — keyed by master ID.
    draftFlagState = {};
    Object.values(nodes).filter(n => n && n.type === 'flag').forEach(n => {
      if (midsForFlag(n).length) return;
      const name = n.flagBindingName || n.label || '';
      draftFlagState[name] = Number(n.flagValue) === 1;
    });

    // 2) Override draftFlagState from saved cfg_user_state if present.
    //    2a) v1.53 — SERVER-SIDE thickness defaults: a flag node's
    //        flagVarDefault (metres, set in the Explorer) is the base layer,
    //        so a fresh browser inherits the body's design thicknesses with
    //        no paste or clicking. The node field travels with snapshots and
    //        cross-body restores for free.
    //    2b) per-browser layer from cfg_user_state ON TOP — including
    //        explicit ZERO tombstones ("this side deliberately cleared", the
    //        copy-zero write): without them, a radio switch would resurrect
    //        the deselected side's default on the next load and the
    //        -{X EPS}-{X PU} pairs would double-deduct.
    draftFlagVars = {};
    Object.values(nodes).filter(n => n && n.type === 'flag').forEach(n => {
      const name = n.flagBindingName || n.label || '';
      const dv = Number(n.flagVarDefault);
      if (name && Number.isFinite(dv) && dv > 0) draftFlagVars[name] = dv;
    });
    try {
      const rawCfg = localStorage.getItem(`cfg_user_state_${tid}`);
      if (rawCfg) {
        const cfgState = JSON.parse(rawCfg);
        Object.entries(cfgState.flags || {}).forEach(([name, on]) => {
          if (name in draftFlagState) draftFlagState[name] = !!on;
        });
        Object.entries(cfgState.flagVars || {}).forEach(([name, v]) => {
          const num = Number(v);
          if (Number.isFinite(num) && num >= 0) draftFlagVars[name] = num;
        });
      }
    } catch(_) {}

    // 4) Seed bodyOptionSelections from draft selectionValue, falling back to body_option_default.
    //    Apply the same on/off to ALL master rows sharing the name (handles trailers with
    //    duplicate masters where one owns the section).
    Object.values(nodes).filter(n => n && n.type === 'category').forEach(n => {
      const mids = midsFor(n);
      if (!mids.length) return;
      // Skip if any of the masters is already explicitly tracked.
      if (mids.some(mid => String(mid) in bodyOptionSelections)) return;
      let on;
      const catSelMode = n.selectionMode || 'container';
      if (Number(n.selectionValue) === 1) {
        on = true;
      } else if (catSelMode === 'container') {
        // Container mode = "always-included" (no user toggle in the UI).
        // Force ON so the BOM section and any linked items always appear.
        on = true;
      } else {
        // radio / tickbox: honour body_option_default as the initial pick.
        on = mids.some(mid => {
          const row = bomData.find(r => r.id === mid);
          return row && row.body_option_default;
        });
      }
      mids.forEach(mid => { bodyOptionSelections[String(mid)] = on; });
    });

    // 5) Enforce radio constraint on category siblings (selectionMode='radio').
    //    Tracks ALL siblings (master-bearing AND masterless) — the radio group
    //    in the DOM spans both kinds, so seeding must too.
    draftCategoryRadioState = {};
    const catRadioGroups = new Map();
    Object.values(nodes)
      .filter(n => n && n.type === 'category' && (n.selectionMode || 'container') === 'radio')
      .forEach(n => {
        const key = `${n.parentId || 'root'}`;
        if (!catRadioGroups.has(key)) catRadioGroups.set(key, []);
        catRadioGroups.get(key).push(n);
      });
    catRadioGroups.forEach((group, parentKey) => {
      const allMids = group.map(n => midsFor(n));
      // Find which member is currently "on": either a master is selected, or
      // selectionValue=1 wins. Default to the first in draft order.
      let onIndex = allMids.findIndex(mids => mids.some(mid => bodyOptionSelections[String(mid)]));
      if (onIndex < 0) onIndex = group.findIndex(n => Number(n.selectionValue) === 1);
      if (onIndex < 0) onIndex = 0;
      // Apply: master-bearing siblings get their masters set; the selected
      // member's sourceCategoryKey is recorded for masterless tracking.
      allMids.forEach((mids, i) => {
        const v = (i === onIndex);
        mids.forEach(mid => { bodyOptionSelections[String(mid)] = v; });
      });
      const selectedNode = group[onIndex];
      if (selectedNode && selectedNode.sourceCategoryKey) {
        draftCategoryRadioState[String(parentKey)] = selectedNode.sourceCategoryKey;
      }
    });

    // 5b) Seed draftMasterlessCatState for masterless TICKBOX categories.
    //     These have no body-option master to track via bodyOptionSelections, so
    //     their on/off state lives in a dedicated map keyed by sourceCategoryKey.
    draftMasterlessCatState = {};
    Object.values(nodes)
      .filter(n => n && n.type === 'category' && (n.selectionMode || 'container') === 'tickbox')
      .forEach(n => {
        const mids = midsFor(n);
        if (mids.length) return; // master-bearing tickboxes use bodyOptionSelections
        if (!n.sourceCategoryKey) return;
        draftMasterlessCatState[n.sourceCategoryKey] = Number(n.selectionValue) === 1;
      });

    // 6) Seed bodyOptionSelections for BOUND flags (ID-keyed). Each bound flag
    //    toggles ALL masters sharing its bound master's material name (lockstep
    //    flip so the section-owner master is in sync with the BODY-OPTIONS master).
    Object.values(nodes).filter(n => n && n.type === 'flag').forEach(n => {
      const mids = midsForFlag(n);
      if (!mids.length) return;
      // Skip if any of the masters is already tracked (user state takes precedence).
      if (mids.some(mid => String(mid) in bodyOptionSelections)) return;
      const on = Number(n.flagValue) === 1;
      mids.forEach(mid => { bodyOptionSelections[String(mid)] = on; });
    });

    // 7) Enforce radio constraint across ALL flag siblings (bound + unbound) in
    //    the same parent. They share one UI radio group so only one may be on.
    const flagRadioGroups = new Map();
    Object.values(nodes)
      .filter(n => n && n.type === 'flag' && (n.flagMode || 'tickbox') === 'radio')
      .forEach(n => {
        const key = `${n.parentId || 'root'}`;
        if (!flagRadioGroups.has(key)) flagRadioGroups.set(key, []);
        flagRadioGroups.get(key).push(n);
      });
    function isFlagOn(n) {
      const mids = midsForFlag(n);
      if (mids.length) return mids.some(mid => !!bodyOptionSelections[String(mid)]);
      const name = n.flagBindingName || n.label || '';
      return !!draftFlagState[name];
    }
    function setFlag(n, v) {
      const mids = midsForFlag(n);
      if (mids.length) {
        mids.forEach(mid => { bodyOptionSelections[String(mid)] = !!v; });
      } else {
        const name = n.flagBindingName || n.label || '';
        draftFlagState[name] = !!v;
      }
    }
    flagRadioGroups.forEach(group => {
      // The draft is authoritative for radio groups on load: the flag with
      // flagValue=1 is selected, all others off. All-off is allowed — a radio
      // group is "at most one", not "exactly one". Applied unconditionally so a
      // stale per-costing selection can't override the configured default, and
      // so a deliberately all-off group is not force-set to its first flag.
      const onIdx = group.findIndex(n => Number(n.flagValue) === 1);
      group.forEach((n, i) => setFlag(n, i === onIdx));
    });

    // 8) Seed draftFolderState for radio/tickbox folders from node.folderValue.
    draftFolderState = {};
    Object.values(nodes).filter(n => n && n.type === 'folder').forEach(n => {
      const mode = n.folderMode || 'container';
      if (mode === 'radio' || mode === 'tickbox') {
        draftFolderState[n.id] = Number(n.folderValue) === 1;
      }
    });
    // Enforce radio constraint: among sibling radio folders, exactly one is on.
    // Default to the first if none is marked on.
    const _folderRadioGroups = new Map();
    Object.values(nodes)
      .filter(n => n && n.type === 'folder' && (n.folderMode || 'container') === 'radio')
      .forEach(n => {
        const key = String(n.parentId || 'root');
        if (!_folderRadioGroups.has(key)) _folderRadioGroups.set(key, []);
        _folderRadioGroups.get(key).push(n);
      });
    _folderRadioGroups.forEach(group => {
      let onIndex = group.findIndex(n => draftFolderState[n.id]);
      if (onIndex < 0) onIndex = 0;   // default: first folder in group
      group.forEach((n, i) => { draftFolderState[n.id] = (i === onIndex); });
    });

    // 9) For folders that are OFF (radio/tickbox), zero out their descendants'
    //    bodyOptionSelections so they're excluded from the initial calculation.
    Object.values(nodes).filter(n => n && n.type === 'folder').forEach(n => {
      const mode = n.folderMode || 'container';
      if ((mode === 'radio' || mode === 'tickbox') && !draftFolderState[n.id]) {
        _folderDescendantMids(n.id).forEach(mid => { bodyOptionSelections[String(mid)] = false; });
      }
    });

    // 10) Sync drdSrdEnabled from the draft's initial folder/category state so
    //     the first BOM render respects which door group is active.
    _syncDrdSrdFromDraft();
  }

  // Colour palette — one colour per nesting depth, cycling if deeper.
  const DEPTH_COLORS = ['#f0922a', '#56b08a', '#c49a3c', '#9b72cf', '#d4706a'];

  const S = {
    lbl:     'display:flex;align-items:center;gap:6px;cursor:pointer;user-select:none;margin-bottom:4px;font-size:12px;line-height:1.4',
    inp:     'accent-color:var(--blue);width:13px;height:13px;cursor:pointer;flex-shrink:0',
    lblDim:  'display:flex;align-items:center;gap:6px;cursor:pointer;user-select:none;margin-bottom:4px;font-size:12px;line-height:1.4;opacity:0.7',
  };

  // Returns a depth-shaded left-border child block style.
  function childBlock(depth) {
    const c = DEPTH_COLORS[depth % DEPTH_COLORS.length];
    return `padding-left:12px;margin-left:5px;border-left:2px solid ${c}44;padding-top:3px;margin-top:2px`;
  }

  // Folder header: bold, coloured, uppercase with a small chevron prefix.
  function folderHeaderStyle(depth) {
    const c = DEPTH_COLORS[depth % DEPTH_COLORS.length];
    const mt = depth === 0 ? '14px' : '10px';
    const fs = depth === 0 ? '10px' : '9px';
    return `margin-top:${mt};margin-bottom:6px;font-size:${fs};font-weight:700;letter-spacing:.7px;color:${c};text-transform:uppercase;display:flex;align-items:center;gap:4px`;
  }

  // Returns a click-to-edit bv-edit span if any of the given master IDs has a
  // variable_value set on its BOM row, otherwise returns ''. Mirrors optLabel()
  // in the legacy renderer so both layouts show the editable metric suffix.
  function bvEditSpan(mids) {
    for (const mid of mids) {
      const row = bomData.find(r => r.id === mid);
      // v1.44.2 — EPS/PU pair rows render the span even when variable_value is
      // NULL (shown as 0.000): a missing thickness must be loud + editable,
      // never invisible. Non-pair rows keep the null-hides-span behaviour.
      if (row && (row.variable_value != null || _isInsulationPairMember(row))) {
        const nm = escHtml(row.material_name || '');
        return ` <span class="bv-edit" data-bom-id="${row.id}" data-name="${nm}"` +
          ` style="color:#58a6ff;font-size:10px;cursor:pointer;border-bottom:1px dotted #388bfd"` +
          ` title="Click to edit — referenced in formulas as {${nm}}"` +
          ` onclick="event.preventDefault();event.stopPropagation();editBodyVariable(this)">(${Number(row.variable_value || 0).toFixed(3)} m)</span>`;
      }
    }
    return '';
  }

  // v1.53 — thickness suffix for NAME-ONLY flags, the masterless counterpart
  // of bvEditSpan: on a body with no is_body_option rows there is no
  // variable_value to show, so the value lives in draftFlagVars (metres) and
  // reaches the calc as a name-keyed body_variable_override. Rendered ONLY
  // when some formula on this body references {NAME} (case-insensitive, the
  // engine's own lookup rule) — the suffix can never show a number the calc
  // ignores. Referenced-but-unset is LOUD: the engine substitutes 0 for an
  // unknown token, which silently zeroes the row (the v1.44 quiet-zero class).
  // v1.53.1 — never for a MASTER-named flag: its thickness is the BOM row's
  // variable_value (bvEditSpan), and a draft-flag value for that name is
  // never sent (_draftFlagVariables), so the suffix would show a dead number.
  const wiredVarNames = _wiredFlagVarNames(bomData);
  const masterVarNames = _masterBodyVarNameSet();
  function flagVarSpan(name) {
    const key = String(name || '').trim().toUpperCase();
    if (!key || masterVarNames.has(key) || !wiredVarNames.has(key)) return '';
    const esc = escHtml(String(name));
    const v = Number(draftFlagVars[name]);
    if (Number.isFinite(v) && v > 0) {
      return ` <span class="flag-var-edit" data-flag-var="${esc}"` +
        ` style="color:#58a6ff;font-size:10px;cursor:pointer;border-bottom:1px dotted #388bfd"` +
        ` title="Click to edit — referenced in formulas as {${esc}}">(${v.toFixed(3)} m)</span>`;
    }
    return ` <span class="flag-var-edit" data-flag-var="${esc}"` +
      ` style="color:var(--orange);font-size:10px;cursor:pointer;border-bottom:1px dotted var(--orange);font-weight:700"` +
      ` title="This body's formulas reference {${esc}} — until a thickness is set the formula computes with 0">(set thickness)</span>`;
  }

  // Recursive renderer.
  function renderNode(nodeId, depth) {
    const node = nodes[nodeId];
    if (!node) return '';

    if (node.type === 'folder') {
      const c    = DEPTH_COLORS[depth % DEPTH_COLORS.length];
      const mode = node.folderMode || 'container';
      const kids = node.childIds || [];

      if (mode === 'radio' || mode === 'tickbox') {
        // Selectable folder — renders with a radio/checkbox so the user can
        // pick one branch (radio) or toggle an entire branch on/off (tickbox).
        const isRadio = mode === 'radio';
        const pid     = node.parentId || 'root';
        const type    = isRadio ? 'radio' : 'checkbox';
        const grpAttr = isRadio ? ` name="dff-${pid}"` : '';
        const on      = !!draftFolderState[nodeId];
        let h = `<label style="${folderHeaderStyle(depth)}"><input type="${type}"${grpAttr} data-draft-folder="${nodeId}" ${on ? 'checked' : ''} style="${S.inp}"><span style="color:${c}">${node.label}</span></label>`;
        if (kids.length) {
          const inner = kids.map(cid => renderNode(cid, depth + 1)).join('');
          h += `<div data-folder-children="${nodeId}" style="${childBlock(depth)}${on ? '' : ';display:none'}">${inner}</div>`;
        }
        return h;
      }

      // Container (default): plain coloured header, no toggle.
      // data-jump-folder lets the click handler scroll to the first child BOM section.
      let h = `<div style="${folderHeaderStyle(depth)};cursor:pointer" data-jump-folder="${nodeId}"><span style="color:${c};font-size:8px">&#9658;</span>${node.label}</div>`;
      if (kids.length) {
        const inner = kids.map(cid => renderNode(cid, depth + 1)).join('');
        h += `<div style="${childBlock(depth)}">${inner}</div>`;
      }
      return h;
    }

    if (node.type === 'flag') {
      const name    = node.flagBindingName || node.label || '';
      const mode    = node.flagMode || 'tickbox';
      const isRadio = mode === 'radio';
      const type    = isRadio ? 'radio' : 'checkbox';
      const pid     = node.parentId || 'root';
      const grpAttr = isRadio ? ` name="dff-${pid}"` : '';
      const esc     = name.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      const mids    = midsForFlag(node);
      const lblStyle = depth > 1 ? S.lblDim : S.lbl;
      // Resolve parent category key so clicking the flag label also jumps to its BOM section.
      const parentNode = node.parentId ? nodes[node.parentId] : null;
      const flagJumpKey = parentNode && parentNode.type === 'category'
        ? (parentNode.sourceCategoryKey || parentNode.label || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')
        : '';
      const flagJumpAttr = flagJumpKey ? ` data-jump-cat="${flagJumpKey}"` : '';
      if (mids.length) {
        // Bound flag → toggles BOM masters by ID. UI shows the flag label but state
        // lives in bodyOptionSelections, keyed by master row id.
        const on = mids.some(mid => !!bodyOptionSelections[String(mid)]);
        return `<label style="${lblStyle}"><input type="${type}"${grpAttr} data-draft-flag-mids="${mids.join(',')}" data-draft-flag-name="${esc}" ${on ? 'checked' : ''} style="${S.inp}"><span${flagJumpAttr}>${node.label}${bvEditSpan(mids)}</span></label>`;
      }
      // Unbound flag → name-only fallback via flag_overrides.
      const on = !!draftFlagState[name];
      return `<label style="${lblStyle}"><input type="${type}"${grpAttr} data-draft-flag="${esc}" ${on ? 'checked' : ''} style="${S.inp}"><span${flagJumpAttr}>${node.label}${flagVarSpan(name)}</span></label>`;
    }

    if (node.type === 'category') {
      const mids = midsForCategory(node);
      const mode = node.selectionMode || 'container';
      const isRadio = mode === 'radio';
      const isTickbox = mode === 'tickbox';
      let selfHtml;
      const keyEscCat = (node.sourceCategoryKey || node.label || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      // container mode → always-included; show static label (no toggle).
      if (!isRadio && !isTickbox) {
        selfHtml = `<label style="${S.lbl}"><span style="display:inline-block;width:13px;color:var(--text-dim);text-align:center">•</span><span data-jump-cat="${keyEscCat}" style="cursor:pointer;color:#5b9bd5;font-weight:600" title="Jump to ${escHtml(node.label)} in BOM">${node.label}${bvEditSpan(mids)}</span></label>`;
      } else {
        const pid     = node.parentId || 'root';
        const grpAttr = isRadio ? ` name="dfc-${pid}"` : '';
        const type    = isRadio ? 'radio' : 'checkbox';
        const keyEsc  = keyEscCat;
        if (mids.length) {
          // Master-bearing category → toggle the local master row(s) directly.
          const on = mids.some(mid => !!bodyOptionSelections[String(mid)]);
          const allAttr = ` data-draft-cat-all="${mids.join(',')}"`;
          selfHtml = `<label style="${S.lbl}"><input type="${type}"${grpAttr} data-draft-cat="${mids[0]}"${allAttr} data-draft-cat-key="${keyEsc}" ${on ? 'checked' : ''} style="${S.inp}"><span data-jump-cat="${keyEsc}" title="Jump to ${escHtml(node.label)} in BOM">${node.label}${bvEditSpan(mids)}</span></label>`;
        } else {
          // Masterless category: still render the toggle. State is tracked by
          // sourceCategoryKey in draftCategoryRadioState; server-side inclusion is
          // driven by excluded_categories (section name) which already handles the
          // ungated-section case correctly.
          const on = isRadio
            ? (draftCategoryRadioState[String(pid)] === node.sourceCategoryKey)
            : !!draftMasterlessCatState[node.sourceCategoryKey]; // tickbox: tracked in draftMasterlessCatState
          selfHtml = `<label style="${S.lbl}"><input type="${type}"${grpAttr} data-draft-cat-key="${keyEsc}" data-draft-cat-masterless="1" ${on ? 'checked' : ''} style="${S.inp}"><span data-jump-cat="${keyEsc}" title="Jump to ${escHtml(node.label)} in BOM">${node.label}</span></label>`;
        }
      }
      // Render any flag/condition children nested under this category.
      const kids = (node.childIds || []).filter(cid => nodes[cid]);
      if (kids.length) {
        const inner = kids.map(cid => renderNode(cid, depth + 1)).join('');
        selfHtml += `<div style="${childBlock(depth)}">${inner}</div>`;
      }
      return selfHtml;
    }

    return '';
  }

  const html = (draft.rootIds || []).map(id => renderNode(id, 0)).join('');
  if (!html.trim()) return false;

  list.innerHTML = html;
  section.style.display = '';

  // Re-sync every input's `checked` state from current bodyOptionSelections /
  // draftFlagState. Lets a single toggle propagate visually to every other input
  // that references the same underlying master IDs (e.g. a flag click clearing
  // the masters that a sibling category radio shows).
  function syncInputs() {
    list.querySelectorAll('[data-draft-cat-all]').forEach(el => {
      const mids = (el.dataset.draftCatAll || '').split(',').filter(Boolean);
      el.checked = mids.some(mid => !!bodyOptionSelections[String(mid)]);
    });
    // Masterless categories: radios tracked by draftCategoryRadioState; tickboxes by draftMasterlessCatState.
    list.querySelectorAll('[data-draft-cat-masterless]').forEach(el => {
      if (el.type === 'radio') {
        const name = el.name || ''; // dfc-<parentId>
        const pid = name.startsWith('dfc-') ? name.slice(4) : '';
        el.checked = !!(pid && draftCategoryRadioState[pid] === el.dataset.draftCatKey);
      } else {
        el.checked = !!draftMasterlessCatState[el.dataset.draftCatKey];
      }
    });
    list.querySelectorAll('[data-draft-flag-mids]').forEach(el => {
      const mids = (el.dataset.draftFlagMids || '').split(',').filter(Boolean);
      el.checked = mids.some(mid => !!bodyOptionSelections[String(mid)]);
    });
    list.querySelectorAll('[data-draft-flag]').forEach(el => {
      el.checked = !!draftFlagState[el.dataset.draftFlag];
    });
    // Sync selectable folder inputs and their children visibility.
    list.querySelectorAll('[data-draft-folder]').forEach(el => {
      const on = !!draftFolderState[el.dataset.draftFolder];
      el.checked = on;
      const childDiv = list.querySelector(`[data-folder-children="${el.dataset.draftFolder}"]`);
      if (childDiv) childDiv.style.display = on ? '' : 'none';
    });
  }

  // Clear all sibling flags in the same radio group, regardless of store.
  function clearFlagRadioGroup(name) {
    list.querySelectorAll(`input[name="${name}"][data-draft-flag-mids]`).forEach(s => {
      (s.dataset.draftFlagMids || '').split(',').filter(Boolean)
        .forEach(mid => { bodyOptionSelections[String(mid)] = false; });
    });
    list.querySelectorAll(`input[name="${name}"][data-draft-flag]`).forEach(s => {
      draftFlagState[s.dataset.draftFlag] = false;
    });
  }

  // Wire bound-flag handlers — toggle BOM masters by ID via bodyOptionSelections.
  list.querySelectorAll('[data-draft-flag-mids]').forEach(el => {
    el.addEventListener('change', async () => {
      const myMids = (el.dataset.draftFlagMids || '').split(',').filter(Boolean);
      if (el.type === 'radio' && el.name) {
        clearFlagRadioGroup(el.name);
        myMids.forEach(mid => { bodyOptionSelections[String(mid)] = true; });
      } else {
        myMids.forEach(mid => { bodyOptionSelections[String(mid)] = el.checked; });
      }
      saveBodyOptSel();
      _saveDraftFlagState(tid);
      // Insulation EPS/PU radio switch → carry thickness to the selected side.
      if (el.type === 'radio' && myMids.length) {
        await _applyInsulationCopyZero(myMids[0]);
        renderBodyOptions(bomData); // refresh bv-edit text + re-run guard
        scheduleCalc();
        return;
      }
      syncInputs();
      scheduleCalc();
    });
  });

  // v1.53 — click-to-edit for name-only flag thickness (metres). promptModal,
  // never a native prompt: the costings embed iframe swallows those silently.
  list.querySelectorAll('.flag-var-edit').forEach(el => {
    el.addEventListener('click', async (ev) => {
      ev.preventDefault();       // a click inside the <label> must not toggle the flag
      ev.stopPropagation();
      const name = el.dataset.flagVar || '';
      if (!name) return;
      const cur = draftFlagVars[name];
      const raw = await promptModal(
        `Thickness for ${name} in METRES (e.g. 0.076 for 76 mm). Enter 0 to clear this side.`,
        cur != null ? String(cur) : '',
        { title: 'Insulation thickness', okText: 'Save' }
      );
      if (raw == null || String(raw).trim() === '') return;   // cancelled / empty
      const v = Number(String(raw).trim().replace(',', '.'));
      if (!Number.isFinite(v) || v < 0 || v >= 1) {
        toast('Thickness must be a number between 0 and 1 metre', 'warn');
        return;
      }
      draftFlagVars[name] = v;   // 0 = explicit tombstone (server default stays suppressed)
      _saveDraftFlagState(tid);
      renderBodyOptions(bomData);   // refresh the suffix text
      scheduleCalc();
    });
  });

  // Wire unbound-flag handlers (legacy text-based via flag_overrides).
  list.querySelectorAll('[data-draft-flag]').forEach(el => {
    el.addEventListener('change', () => {
      let varsMoved = false;
      if (el.type === 'radio' && el.name) {
        clearFlagRadioGroup(el.name);
        // v1.53 — thickness follows the selection (the classic copy-zero,
        // name-keyed): carry a sibling's thickness onto the newly selected
        // side when it has none of its own, then clear every sibling's value.
        // Formulas deduct BOTH sides of a pair (-{X EPS}-{X PU}), so a stale
        // value on the deselected side would silently double-deduct.
        const myName = el.dataset.draftFlag;
        const sibNames = [...list.querySelectorAll(`input[name="${el.name}"][data-draft-flag]`)]
          .map(s => s.dataset.draftFlag)
          .filter(n => n && n !== myName);
        const carried = sibNames
          .map(n => Number(draftFlagVars[n]))
          .find(v => Number.isFinite(v) && v > 0);
        sibNames.forEach(n => {
          // Explicit ZERO tombstone, never delete: a deleted entry would let
          // the flag's server-side default resurrect on the next load and
          // double-count in the -{X EPS}-{X PU} deduction pairs.
          if (Number(draftFlagVars[n]) !== 0) varsMoved = true;
          draftFlagVars[n] = 0;
        });
        if (myName && !(Number(draftFlagVars[myName]) > 0) && carried) {
          draftFlagVars[myName] = carried;
          varsMoved = true;
        }
      }
      draftFlagState[el.dataset.draftFlag] = el.checked;
      _saveDraftFlagState(tid);
      saveBodyOptSel();
      if (varsMoved) {
        renderBodyOptions(bomData);   // refresh the (x.xxx m) suffixes
        scheduleCalc();
        return;
      }
      syncInputs();
      scheduleCalc();
    });
  });

  // Helper: clear all master selections for every sibling in a category radio
  // group (regardless of master-bearing vs masterless), and also wipe the
  // group's masterless selection slot.
  function clearCategoryRadioGroup(radioName) {
    const pid = radioName.startsWith('dfc-') ? radioName.slice(4) : '';
    list.querySelectorAll(`input[name="${radioName}"][data-draft-cat]`).forEach(s => {
      const siblingMids = (s.dataset.draftCatAll || s.dataset.draftCat).split(',').filter(Boolean);
      siblingMids.forEach(mid => { bodyOptionSelections[String(mid)] = false; });
    });
    if (pid) delete draftCategoryRadioState[pid];
  }

  // Wire master-bearing category handlers.
  list.querySelectorAll('[data-draft-cat]').forEach(el => {
    el.addEventListener('change', async () => {
      const myMids = (el.dataset.draftCatAll || el.dataset.draftCat).split(',').filter(Boolean);
      if (el.type === 'radio' && el.name) {
        clearCategoryRadioGroup(el.name);
        myMids.forEach(mid => { bodyOptionSelections[String(mid)] = true; });
        // Also remember this group's selected key — keeps draftCategoryRadioState
        // consistent for excluded_categories computation in runCalc.
        const pid = el.name.startsWith('dfc-') ? el.name.slice(4) : '';
        if (pid && el.dataset.draftCatKey) draftCategoryRadioState[pid] = el.dataset.draftCatKey;
      } else {
        myMids.forEach(mid => { bodyOptionSelections[String(mid)] = el.checked; });
      }
      await _syncDoorAndCarry(_doorFromSelectorName(el.closest('label')?.textContent || '')); // door-type change carries rear-door thickness
      saveBodyOptSel();
      // Insulation EPS/PU radio switch → carry thickness to the selected side.
      if (el.type === 'radio' && myMids.length) {
        await _applyInsulationCopyZero(myMids[0]);
        renderBodyOptions(bomData); // refresh bv-edit text + re-run guard
        scheduleCalc();
        return;
      }
      syncInputs();
      scheduleCalc();
    });
  });

  // Wire MASTERLESS category handlers (no local master to toggle — selection
  // is tracked by sourceCategoryKey and the server gates the section via the
  // excluded_categories name list).
  list.querySelectorAll('[data-draft-cat-masterless]').forEach(el => {
    el.addEventListener('change', async () => {
      if (el.type === 'radio' && el.name) {
        clearCategoryRadioGroup(el.name);
        const pid = el.name.startsWith('dfc-') ? el.name.slice(4) : '';
        if (pid && el.dataset.draftCatKey) draftCategoryRadioState[pid] = el.dataset.draftCatKey;
      } else if (el.type === 'checkbox' && el.dataset.draftCatKey) {
        // Masterless tickbox: persist toggle state so syncInputs() and
        // draftExcludedSections can read it correctly.
        draftMasterlessCatState[el.dataset.draftCatKey] = el.checked;
      }
      await _syncDoorAndCarry(_doorFromSelectorName(el.closest('label')?.textContent || '')); // door-type change carries rear-door thickness
      saveBodyOptSel();
      syncInputs();
      scheduleCalc();
    });
  });

  // Wire selectable folder (radio/tickbox) handlers.
  list.querySelectorAll('[data-draft-folder]').forEach(el => {
    el.addEventListener('change', async () => {
      const nodeId = el.dataset.draftFolder;
      const node   = nodes[nodeId];
      if (!node) return;
      const mode = node.folderMode || 'container';

      if (mode === 'radio' && el.name) {
        // Turn off every sibling radio folder in the same name group.
        list.querySelectorAll(`input[name="${el.name}"][data-draft-folder]`).forEach(sib => {
          const sibId = sib.dataset.draftFolder;
          if (sibId === nodeId) return;
          draftFolderState[sibId] = false;
          const sibDiv = list.querySelector(`[data-folder-children="${sibId}"]`);
          if (sibDiv) sibDiv.style.display = 'none';
          // Zero out the deactivated sibling branch so it's excluded from calc.
          _folderDescendantMids(sibId).forEach(mid => { bodyOptionSelections[String(mid)] = false; });
        });
      }

      draftFolderState[nodeId] = el.checked;
      const myDiv = list.querySelector(`[data-folder-children="${nodeId}"]`);
      if (myDiv) myDiv.style.display = el.checked ? '' : 'none';

      if (el.checked) {
        // Folder turned on — re-seed its branch from draft defaults so BOM
        // sections reappear. (They were zeroed during initial seeding when the
        // folder was off, so we must restore them explicitly here.)
        _restoreFolderBranch(nodeId);
      } else {
        // Folder turned off — exclude its whole branch from the calculation.
        _folderDescendantMids(nodeId).forEach(mid => { bodyOptionSelections[String(mid)] = false; });
      }

      // Sync the legacy drdSrdEnabled gate so SRD/DRD BOM sections
      // appear/disappear correctly when door-type folders are toggled, and
      // carry the rear-door insulation thickness onto the chosen door.
      await _syncDoorAndCarry(_doorFromSelectorName(el.closest('label')?.textContent || ''));
      saveBodyOptSel();
      syncInputs();
      scheduleCalc();
    });
  });

  // Click on a category label or folder header → jump to matching BOM section.
  list.addEventListener('click', e => {
    const catSpan   = e.target.closest('[data-jump-cat]');
    const folderDiv = !catSpan && e.target.closest('[data-jump-folder]');

    let targetKey = null;
    if (catSpan) {
      targetKey = catSpan.dataset.jumpCat;
    } else if (folderDiv) {
      // Find the first child category of this folder node and use its section key.
      const fid = folderDiv.dataset.jumpFolder;
      const folderNode = nodes[fid];
      if (folderNode) {
        for (const cid of (folderNode.childIds || [])) {
          const child = nodes[cid];
          if (child && child.type === 'category' && child.sourceCategoryKey) {
            targetKey = child.sourceCategoryKey;
            break;
          }
        }
      }
    }

    if (!targetKey) return;
    const normKey = targetKey.toUpperCase().trim();

    // Locate the matching BOM group header row.
    let targetRow = null;
    document.querySelectorAll('.calc-grp-hdr').forEach(row => {
      if ((row.dataset.catName || '').toUpperCase().trim() === normKey) targetRow = row;
    });
    if (!targetRow) return;

    // Collapse every section, then open only the target.
    calcBomCollapseAll(true);
    const gid = targetRow.dataset.catId;
    if (gid) toggleCalcGroup(gid);   // expand the target (it was just collapsed above)

    // Scroll so the header sits at the top of the BOM area, then flash it.
    targetRow.scrollIntoView({ behavior: 'smooth', block: 'start' });
    targetRow.style.outline = '2px solid #5b9bd5';
    targetRow.style.outlineOffset = '-2px';
    setTimeout(() => { targetRow.style.outline = ''; targetRow.style.outlineOffset = ''; }, 1400);
  });

  return true;
}

function renderBodyOptionsTree(tree) {
  // Build the v2 tree HTML for the body-options panel on the costings page.
  // Mirrors the configurator's structure 1:1 but render-only (selections
  // flow through bodyOptionSelections, the same dict used by /api/calculate).
  const section = document.getElementById('body-options-section');
  const list    = document.getElementById('body-options-list');
  if (!section || !list) return;
  if (!tree || !tree.groups || !tree.groups.length) {
    section.style.display = 'none';
    return;
  }
  const tid = +document.getElementById('trailer-select').value;
  // First-load defaults to all-collapsed; subsequent loads honour saved state.
  let collapsed = _loadTreeCollapsed(tid);
  if (collapsed === null) {
    collapsed = new Set();
    tree.groups.forEach(g => collapsed.add(g.id));
    _saveTreeCollapsed(tid, collapsed);
  }
  // Seed every master's selection from body_option_default, but only when
  // the master isn't already present in bodyOptionSelections (so user toggles
  // and prior session state aren't clobbered).
  const allMasters = [];
  const visitGroup = (g) => {
    (g.options || []).forEach(o => {
      const mid = _treeMasterIdFromOpt(o);
      if (mid != null) allMasters.push({ masterId: mid, name: o.name });
      (o.linkedFlagGroups || []).forEach(visitGroup);
      (o.sections || []).forEach(s => (s.flags || []).forEach(f => {
        const fmid = _treeMasterIdFromOpt(f);
        if (fmid != null) allMasters.push({ masterId: fmid, name: f.name });
      }));
    });
    (g.bundles || []).forEach(b => (b.options || []).forEach(o => {
      const mid = _treeMasterIdFromOpt(o);
      if (mid != null) allMasters.push({ masterId: mid, name: o.name });
    }));
  };
  tree.groups.forEach(visitGroup);
  allMasters.forEach(({masterId}) => {
    if (!(String(masterId) in bodyOptionSelections)) {
      const row = _bomRowForMaster(masterId);
      // Match the configurator's seeding behaviour exactly:
      //   - Single-mode masters (gate radios + bundle picks): honour
      //     body_option_default — that's the radio that should start on.
      //   - Multi-mode masters (independent flag tick boxes): start OFF.
      //     The configurator preview doesn't auto-tick from body_option_default,
      //     so the costings page must match — anything else creates the
      //     "ticked here but not there" mismatch the user surfaced.
      // The configurator's persisted user state (cfg_user_state_<tid>) is
      // applied immediately below and overrides this seed when the user has
      // explicitly clicked something.
      const isSingleMode = row && (row.selection_mode || '').toLowerCase() === 'single';
      bodyOptionSelections[String(masterId)] = isSingleMode
        ? !!(row && row.body_option_default)
        : false;
    }
  });
  // Apply the configurator's persisted user state on top of the per-master
  // defaults — but ONLY on the first render per trailer load. After the user
  // starts clicking ticks on this page, re-rendering must NOT overwrite their
  // clicks with the stale configurator state (otherwise tick boxes appear
  // unresponsive). When the trailer changes we re-seed.
  if (_cfgStateSeededForTrailer !== tid) {
    try {
      const rawCfg = localStorage.getItem(`cfg_user_state_${tid}`);
      if (rawCfg) {
        const cfgState = JSON.parse(rawCfg);
        // 1) Flag ticks: keyed by flag NAME. Translate name → master id via allMasters list.
        const masterIdByName = {};
        allMasters.forEach(({masterId, name}) => { masterIdByName[name] = masterId; });
        Object.entries(cfgState.flags || {}).forEach(([name, on]) => {
          const mid = masterIdByName[name];
          if (mid != null) bodyOptionSelections[String(mid)] = !!on;
        });
        // 2) Choice gate radios: keyed by group id (e.g. "gate-24") → optId ("opt-m<mid>").
        Object.entries(cfgState.choice || {}).forEach(([grpId, optId]) => {
          const g = tree.groups.find(x => x.id === grpId && x.kind === 'choice');
          if (!g) return;
          const m = /^opt-m(\d+)$/.exec(optId);
          if (!m) return;
          const winnerMid = parseInt(m[1], 10);
          // Force this radio on, all other options in the gate off.
          (g.options || []).forEach(o => {
            const omid = _treeMasterIdFromOpt(o);
            if (omid != null) bodyOptionSelections[String(omid)] = (omid === winnerMid);
          });
        });
      }
    } catch(_) {}
    _cfgStateSeededForTrailer = tid;
  }
  // Mirror the configurator's default-active behaviour exactly:
  //   - Choice gates: when no option in a gate is on, force the gate's
  //     defaultId (which falls back to the first option if no master carries
  //     body_option_default=true) so the user starts on a valid radio state.
  //   - Bundles inside flag groups: same rule — at least one must be on.
  //   - Independent flags (tick): leave off by default — matches configurator.
  // Skips gates / bundles that already have a selection (user's prior state).
  const _ensureOneOn = (options, defaultId) => {
    const ids = options.map(o => _treeMasterIdFromOpt(o)).filter(x => x != null);
    if (!ids.length) return;
    const anyOn = ids.some(mid => bodyOptionSelections[String(mid)]);
    if (anyOn) return;
    const targetOpt = options.find(o => o.id === defaultId) || options[0];
    const targetMid = targetOpt ? _treeMasterIdFromOpt(targetOpt) : null;
    if (targetMid == null) return;
    // Set the target on; ensure all siblings are off (mutex).
    ids.forEach(mid => { bodyOptionSelections[String(mid)] = (mid === targetMid); });
  };
  tree.groups.forEach(g => {
    if (g.kind === 'choice') {
      _ensureOneOn(g.options || [], g.defaultId);
      // Linked flag groups under whichever option is active also need their
      // bundles seeded so the same defaults render in costings.
      (g.options || []).forEach(o => {
        (o.linkedFlagGroups || []).forEach(lg => {
          (lg.bundles || []).forEach(b => _ensureOneOn(b.options || [], b.defaultId));
        });
      });
    } else if (g.kind === 'flags') {
      (g.bundles || []).forEach(b => _ensureOneOn(b.options || [], b.defaultId));
    }
  });

  // ── Markup helpers ────────────────────────────────────────────────────────
  const esc = (s) => String(s || '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const chev = (k) => collapsed.has(k) ? '▶' : '▼';

  function renderOption(grp, opt, isActiveRadio) {
    const mid = _treeMasterIdFromOpt(opt);
    const sel = mid != null ? !!bodyOptionSelections[String(mid)] : false;
    // For choice gates, the option is a radio. Use mid for selection tracking.
    const indicator = `<span class="cfg-tree-radio ${sel ? 'on' : ''}"
      style="width:12px;height:12px;border-radius:50%;border:1px solid var(--border);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0">
      ${sel ? '<span style="width:6px;height:6px;border-radius:50%;background:var(--blue);display:inline-block"></span>' : ''}
    </span>`;
    const row = _bomRowForMaster(mid);
    const priceTail = (row && row.price > 0)
      ? ` <span style="color:var(--text-dim);font-size:10px">(${fmt(row.price)})</span>`
      : '';
    const star = (opt.id === grp.defaultId) ? ` <span style="color:#f0a500;font-size:10px;margin-left:4px">★</span>` : '';
    return `<div class="bot-opt-row" data-kind="choice" data-grp="${esc(grp.id)}" data-opt="${esc(opt.id)}" data-mid="${mid ?? ''}"
      style="display:flex;align-items:center;gap:6px;padding:3px 8px 3px 24px;cursor:pointer;font-size:12px;
        color:${sel ? 'var(--text)':'var(--text-dim)'};font-weight:${sel ? 600:400}">
      ${indicator}<span>${esc(opt.name)}${priceTail}${star}</span>
    </div>`;
  }

  function renderFlagBundleOpt(bundle, opt) {
    const mid = _treeMasterIdFromOpt(opt);
    const sel = mid != null ? !!bodyOptionSelections[String(mid)] : false;
    const indicator = `<span class="cfg-tree-radio ${sel ? 'on' : ''}"
      style="width:12px;height:12px;border-radius:50%;border:1px solid var(--border);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0">
      ${sel ? '<span style="width:6px;height:6px;border-radius:50%;background:#a371f7;display:inline-block"></span>' : ''}
    </span>`;
    const row = _bomRowForMaster(mid);
    const priceTail = (row && row.price > 0)
      ? ` <span style="color:var(--text-dim);font-size:10px">(${fmt(row.price)})</span>`
      : '';
    return `<div class="bot-opt-row" data-kind="bundle" data-bundle="${esc(bundle.id)}" data-opt="${esc(opt.id)}" data-mid="${mid ?? ''}"
      style="display:flex;align-items:center;gap:6px;padding:3px 8px 3px 36px;cursor:pointer;font-size:12px;
        color:${sel ? 'var(--text)':'var(--text-dim)'};font-weight:${sel ? 600:400}">
      ${indicator}<span>${esc(opt.name)}${priceTail}</span>
    </div>`;
  }

  function renderFlagTick(opt) {
    const mid = _treeMasterIdFromOpt(opt);
    const sel = mid != null ? !!bodyOptionSelections[String(mid)] : false;
    const isRadio = (opt.style || 'tick') === 'radio';
    const box = isRadio
      ? `<span class="cfg-tree-radio ${sel ? 'on' : ''}"
           style="width:12px;height:12px;border-radius:50%;border:1px solid var(--border);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0">
           ${sel ? '<span style="width:6px;height:6px;border-radius:50%;background:#a371f7;display:inline-block"></span>' : ''}
         </span>`
      : `<span style="width:13px;height:13px;border:1px solid ${sel ? '#a371f7' : 'var(--border)'};background:${sel ? '#a371f7' : 'transparent'};border-radius:3px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;color:#fff;font-size:11px">${sel ? '✓' : ''}</span>`;
    const row = _bomRowForMaster(mid);
    const priceTail = (row && row.price > 0)
      ? ` <span style="color:var(--text-dim);font-size:10px">(${fmt(row.price)})</span>`
      : '';
    return `<div class="bot-opt-row" data-kind="flag" data-opt="${esc(opt.id)}" data-mid="${mid ?? ''}" data-style="${isRadio ? 'radio' : 'tick'}"
      style="display:flex;align-items:center;gap:6px;padding:3px 8px 3px 28px;cursor:pointer;font-size:12px;
        color:${sel ? 'var(--text)':'var(--text-dim)'};font-weight:${sel ? 500:400}">
      ${box}<span>${esc(opt.name)}${priceTail}</span>
    </div>`;
  }

  function renderFlagGroupBody(fg) {
    let h = '';
    (fg.options || []).forEach(o => { h += renderFlagTick(o); });
    (fg.bundles || []).forEach(b => {
      h += `<div style="padding:4px 8px 4px 24px;font-size:10px;color:var(--text-dim);letter-spacing:.5px;text-transform:uppercase">${esc(b.label)} <span style="background:rgba(240,165,0,.15);color:#f0a500;padding:1px 6px;border-radius:8px;margin-left:4px;text-transform:none">pick one</span></div>`;
      (b.options || []).forEach(o => { h += renderFlagBundleOpt(b, o); });
    });
    return h;
  }

  function renderSection(sec) {
    // Renders a section's flags inline (sec.flags = section-bound flag masters).
    // BOM items themselves aren't shown here — the user sees those in the BOM
    // table below. The section row is just a label so flags grouped by section
    // are visible.
    if (!(sec.flags || []).length) return '';
    let h = `<div style="padding:4px 8px 4px 20px;font-size:10px;color:var(--text-dim);letter-spacing:.5px;text-transform:uppercase">▸ ${esc(sec.name)}</div>`;
    (sec.flags || []).forEach(f => { h += renderFlagTick(f); });
    return h;
  }

  function renderGroup(g) {
    const isCollapsed = collapsed.has(g.id);
    const badge = g.kind === 'choice'
      ? '<span style="background:rgba(240,165,0,.15);color:#f0a500;font-size:9px;padding:1px 6px;border-radius:8px;margin-left:6px">pick one</span>'
      : g.kind === 'flags'
      ? '<span style="background:rgba(163,113,247,.18);color:#a371f7;font-size:9px;padding:1px 6px;border-radius:8px;margin-left:6px">flags</span>'
      : '';
    let h = `<div class="bot-grp" data-grp="${esc(g.id)}" style="margin-bottom:6px">
      <div class="bot-grp-hdr" data-grp-toggle="${esc(g.id)}"
        style="display:flex;align-items:center;gap:6px;padding:4px 6px;cursor:pointer;font-size:10px;color:var(--text-dim);
          letter-spacing:1px;text-transform:uppercase;user-select:none;border-radius:4px">
        <span style="width:10px;opacity:.6">${chev(g.id)}</span>
        <span>${esc(g.label)}</span>${badge}
      </div>`;
    if (!isCollapsed) {
      h += `<div style="margin-top:2px">`;
      if (g.kind === 'always') {
        // Always-include sections — items render in the BOM, but section-bound
        // flags belong here.
        (g.sections || []).forEach(s => { h += renderSection(s); });
      } else if (g.kind === 'choice') {
        (g.options || []).forEach(o => {
          h += renderOption(g, o);
          // Linked flag groups nested under the option (only show when option is the active radio)
          const optSel = !!bodyOptionSelections[String(_treeMasterIdFromOpt(o))];
          if (optSel) {
            (o.linkedFlagGroups || []).forEach(lg => {
              const lk = `${g.id}/${o.id}/${lg.id}`;
              const lgCollapsed = collapsed.has(lk);
              h += `<div class="bot-grp" data-grp="${esc(lk)}" style="margin:2px 0 4px 28px;border-left:2px solid rgba(163,113,247,.35);padding-left:8px">
                <div class="bot-grp-hdr" data-grp-toggle="${esc(lk)}"
                  style="display:flex;align-items:center;gap:6px;padding:3px 4px;cursor:pointer;font-size:10px;color:var(--text-dim);
                    letter-spacing:1px;text-transform:uppercase;user-select:none;border-radius:4px">
                  <span style="width:10px;opacity:.6">${chev(lk)}</span>
                  <span>${esc(lg.label)}</span>
                  <span style="background:rgba(163,113,247,.18);color:#a371f7;font-size:9px;padding:1px 6px;border-radius:8px;margin-left:6px">flags</span>
                </div>`;
              if (!lgCollapsed) h += `<div>${renderFlagGroupBody(lg)}</div>`;
              h += `</div>`;
            });
            // Sections under the option carrying section-bound flags
            (o.sections || []).forEach(s => { h += renderSection(s); });
          }
        });
      } else if (g.kind === 'flags') {
        h += renderFlagGroupBody(g);
      }
      h += `</div>`;
    }
    h += `</div>`;
    return h;
  }

  let html = '';
  tree.groups.forEach(g => { html += renderGroup(g); });
  list.innerHTML = html;
  section.style.display = '';
  _bindTreeHandlers(tree, tid, collapsed);
  // RT6 — the tree re-renders itself (expand / collapse, a choice): grey every render, not only renderBodyOptions'
  _greyRuleForbidden();
}

function _bindTreeHandlers(tree, tid, collapsed) {
  const list = document.getElementById('body-options-list');
  if (!list) return;
  // Group toggle (chevron click anywhere on header)
  list.querySelectorAll('[data-grp-toggle]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = el.getAttribute('data-grp-toggle');
      if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
      _saveTreeCollapsed(tid, collapsed);
      renderBodyOptionsTree(tree);
    });
  });
  // Choice option radio click (sets gate selection + unsets siblings)
  list.querySelectorAll('[data-kind="choice"]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const grpId = el.getAttribute('data-grp');
      const optId = el.getAttribute('data-opt');
      const grp = tree.groups.find(g => g.id === grpId);
      if (!grp) return;
      // Set this option master to true, every other option in the gate to false.
      grp.options.forEach(o => {
        const mid = _treeMasterIdFromOpt(o);
        if (mid != null) bodyOptionSelections[String(mid)] = (o.id === optId);
      });
      saveBodyOptSel();
      saveLastSession();
      renderBodyOptionsTree(tree);
      scheduleCalc();
    });
  });
  // Bundle option radio click (within a flag-group bundle: mutex within the bundle)
  list.querySelectorAll('[data-kind="bundle"]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const bundleId = el.getAttribute('data-bundle');
      const optId = el.getAttribute('data-opt');
      // Find the bundle in any group (top-level or nested under linkedFlagGroups)
      let bundle = null;
      const findBundle = (g) => {
        if (!g) return;
        (g.bundles || []).forEach(b => { if (b.id === bundleId) bundle = b; });
        (g.options || []).forEach(o => (o.linkedFlagGroups || []).forEach(findBundle));
      };
      tree.groups.forEach(findBundle);
      if (!bundle) return;
      bundle.options.forEach(o => {
        const mid = _treeMasterIdFromOpt(o);
        if (mid != null) bodyOptionSelections[String(mid)] = (o.id === optId);
      });
      saveBodyOptSel();
      saveLastSession();
      renderBodyOptionsTree(tree);
      scheduleCalc();
    });
  });
  // Flag click — tick toggles, radio sets-only-one within its containing flag-group
  list.querySelectorAll('[data-kind="flag"]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const optId = el.getAttribute('data-opt');
      const style = el.getAttribute('data-style');
      const mid = parseInt(el.getAttribute('data-mid'), 10);
      if (!Number.isFinite(mid)) return;
      if (style === 'radio') {
        // Find the containing flag group so we can mutex its sibling radios.
        let fg = null;
        const findFG = (g) => {
          if (!g) return;
          if (g.kind === 'flags' && (g.options || []).some(o => o.id === optId)) { fg = g; return; }
          (g.options || []).forEach(o => (o.linkedFlagGroups || []).forEach(findFG));
        };
        tree.groups.forEach(findFG);
        if (fg) {
          fg.options.forEach(o => {
            if ((o.style || 'tick') !== 'radio') return;
            const omid = _treeMasterIdFromOpt(o);
            if (omid != null) bodyOptionSelections[String(omid)] = (o.id === optId);
          });
        } else {
          bodyOptionSelections[String(mid)] = true;
        }
      } else {
        bodyOptionSelections[String(mid)] = !bodyOptionSelections[String(mid)];
      }
      saveBodyOptSel();
      saveLastSession();
      renderBodyOptionsTree(tree);
      scheduleCalc();
    });
  });
}

// Public entry point — renders the panel (any of the three paths), enforces
// the insulation invariants (the general radio-owns-thickness rule, then the
// rear-door both-zero heal for folder bodies without pair radios), then
// re-applies the insulation both-zero guard so red highlight + warning persist
// across every re-render (radio switches, folder toggles, recalcs).
function renderBodyOptions(bomItems) {
  renderBodyRuleNote();   // RT5 — outside #body-options-list: drawn from the OUTER function, like the foam block
  _renderBodyOptionsInner(bomItems);
  _greyRuleForbidden();   // RT6 — every renderer's forbidden choice, greyed with the family's rule as its tooltip
  // RT8 — a frozen quote's options are as saved: the heals (which change a thickness and queue a calculation)
  // do not run on it; the panel is locked after every render.
  if (!frozen && !_frozenReadOnly) {
    _enforceInsulationInvariant();
    _enforceRearDoorInvariant();
  }
  validateInsulationPairs();
  _updateNoDoorsWarning();   // v1.43 — no-doors amber guard (both renderers)
  // v1.51 — the foam grade is a costing-level choice, not a BOM row, so it
  // renders from the OUTER function: the three inner renderers (legacy flat,
  // settings draft, configurator tree) each return early on their own path.
  renderInsulationFoam(bomItems);
  if (frozen || _frozenReadOnly) _applyFrozenLock();
}

// RT5 — the body family's rule note (Burt's product rule) in red under BODY OPTIONS: the selected body's
// /api/trailers row carries `rule_note` (its family's), so a new body of the family shows it with no code change.
// Written as TEXT (textContent): an HTML string shows as typed. Hidden when the family has none, for REPAIRS, and
// before a body is picked. Re-drawn on every renderBodyOptions: a body change, a re-open, a re-render.
function renderBodyRuleNote() {
  const box = document.getElementById('body-rule-note');
  const txt = document.getElementById('body-rule-note-text');
  if (!box || !txt) return;
  const tid = document.getElementById('trailer-select')?.value;
  const t = (tid && typeof trailerDefaults !== 'undefined') ? trailerDefaults[+tid] : null;
  const note = (t && typeof t.rule_note === 'string') ? t.rule_note.trim() : '';
  txt.textContent = note;
  box.hidden = !note;
  box.style.display = note ? 'flex' : 'none';
}

// ── RT6 — Burt's insulation rules, enforced (RT6_RULING_1) ───────────────────────────────────────────────────
// The BOM rows carry each insulation master's and cost line's class (rule_class {kind, panel, insulation}) and, when
// the family's rule forbids it, rule_forbidden (the reason) — from the server's one check
// (services/insulation_rules.py). The page never decides a rule itself: it greys what the server says is forbidden,
// shows /api/calculate's breaches, and the server refuses a save or an accept that still carries one.
function _ruleNoteOfBody() {
  const tid = document.getElementById('trailer-select')?.value;
  const t = (tid && typeof trailerDefaults !== 'undefined') ? trailerDefaults[+tid] : null;
  return (t && typeof t.rule_note === 'string') ? t.rule_note.trim() : '';
}

const _RULE_PANEL_LABEL = { DRD: 'the DRD (double rear doors)', SRD: 'the SRD (single rear door)' };
function _rulePanelLabel(panel) { return _RULE_PANEL_LABEL[panel] || `the ${panel}`; }

/** The controls bound to a master in any of the three renderers (flat input, Settings-draft flag, configurator tree
 *  row), plus an unbound draft flag named after it. */
function _ruleControlsFor(row) {
  const list = document.getElementById('body-options-list');
  if (!list) return [];
  const id = String(row.id), nm = String(row.material_name || '').trim().toUpperCase();
  const els = [...list.querySelectorAll(`input[data-bom-id="${id}"]`),
               ...[...list.querySelectorAll('input[data-draft-flag-mids]')]
                  .filter(el => (el.dataset.draftFlagMids || '').split(',').includes(id)),
               ...list.querySelectorAll(`.bot-opt-row[data-mid="${id}"] input`)];
  list.querySelectorAll('input[data-draft-flag]').forEach(el => {
    if (String(el.dataset.draftFlag || '').trim().toUpperCase() === nm) els.push(el);
  });
  return [...new Set(els)];
}

/** A forbidden choice is greyed out, with the rule as its tooltip — even when a draft still offers it. A greyed
 *  choice counts as NOT offered for the foam-picker rule (_puInsulationOffered). */
function _greyRuleForbidden() {
  const note = _ruleNoteOfBody();
  const list = document.getElementById('body-options-list');
  (bomData || []).filter(r => r.is_body_option && r.rule_forbidden).forEach(r => {
    _ruleControlsFor(r).forEach(inp => {
      inp.disabled = true;
      inp.dataset.ruleForbidden = '1';
      const lab = inp.closest('label') || inp.closest('.bot-opt-row') || inp.parentElement;
      if (lab) { lab.classList.add('rule-forbidden'); lab.title = note || r.rule_forbidden; }
    });
    // the configurator tree selects on a click anywhere on the ROW: block it there (capture, before its handler)
    (list ? list.querySelectorAll(`.bot-opt-row[data-mid="${String(r.id)}"]`) : []).forEach(row => {
      row.classList.add('rule-forbidden');
      row.title = note || r.rule_forbidden;
      if (row.dataset.ruleBlocked) return;
      row.dataset.ruleBlocked = '1';
      row.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); }, true);
    });
  });
}

/** Red, under the note: each breach in THIS quote, naming the panel — also a panel the quote does not use (a
 *  forbidden door insulation on the door that is not quoted: RT6_RULING_1 Q8) — each with a Remove. */
function renderRuleBreaches(breaches) {
  const box = document.getElementById('body-rule-breaches');
  if (!box) return;
  const list = Array.isArray(breaches) ? breaches : [];
  box.innerHTML = '';
  box.hidden = !list.length;
  box.style.display = list.length ? 'block' : 'none';
  if (!list.length) return;
  const head = document.createElement('div');
  head.style.fontWeight = '700';
  head.textContent = `This quote breaks the rule above (${list.length}). It cannot be saved until each is removed:`;
  box.appendChild(head);
  const door = _selectedRearDoor();
  list.forEach(b => {
    const row = document.createElement('div');
    row.className = 'rb-row';
    row.dataset.panel = b.panel;
    row.dataset.insulation = b.insulation;
    const unused = _DRDSR_TOGGLE_GROUPS.includes(b.panel) && door && door !== b.panel;
    const where = _rulePanelLabel(b.panel);
    const txt = document.createElement('span');
    txt.textContent = `✖ ${b.insulation} insulation on ${where}` + (unused ? ' — not used on this quote' : '');
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'rb-remove'; btn.textContent = 'Remove';
    btn.title = `Clears ${b.insulation} on ${where} in this quote only. The saved costing changes only when you save.`;
    btn.addEventListener('click', () => removeRuleBreach(b));
    row.append(txt, btn);
    box.appendChild(row);
  });
}

/** Admins only: insulation choices on a ruled body that the check cannot read — reported, never passed silently. */
function renderRuleUnclassified(items) {
  const box = document.getElementById('body-rule-unclassified');
  if (!box) return;
  const list = (typeof isAdmin !== 'undefined' && isAdmin && Array.isArray(items)) ? items : [];
  box.hidden = !list.length;
  box.style.display = list.length ? 'block' : 'none';
  box.textContent = list.length
    ? `Admin: the insulation rule cannot read ${list.length} choice(s) on this body — `
      + list.map(u => `${u.name} (${u.reason})`).join('; ') + '. Fix them in Body Templates.'
    : '';
}

/** Remove one breach from the quote being edited (RT6_RULING_1 Q2): untick the forbidden choice (its master and a
 *  draft-flag alias of its name); when the panel has exactly one allowed insulation, select it the way a click on it
 *  would — the thickness carries over in the quote's overlay AND the edit pins; with none, clear and unpin. A
 *  snapshot-less re-open (edit replay) excludes the forbidden line and brings in the allowed one. Nothing is written
 *  until the user saves — and the save is checked again on the server. */
async function removeRuleBreach(b) {
  // RT8 — a frozen quote's options are as saved: the breach is removed after re-pricing, and saved as a new revision
  if (frozen || _frozenReadOnly) {
    toast('This quote shows its saved prices. Click Update to today’s prices, then Remove, and save as a new revision.', 'warn', 9000);
    return;
  }
  const panel = b.panel, ins = b.insulation;
  const masters = (bomData || []).filter(r => r.is_body_option && r.rule_class && r.rule_class.kind === 'master'
                                              && r.rule_class.panel === panel);
  const bad = masters.filter(r => r.rule_class.insulation === ins);
  const ok  = masters.filter(r => r.rule_class.insulation !== ins && !r.rule_forbidden);
  const prevT = Math.max(0, ...bad.map(r => Number(r.variable_value) || 0),
                         ...bad.map(r => Number((editBodyVarOverrides || {})[r.material_name]) || 0));
  bad.forEach(r => {
    bodyOptionSelections[String(r.id)] = false;
    if (draftFlagState && r.material_name in draftFlagState) draftFlagState[r.material_name] = false;
  });
  if (b.via === 'flag' && draftFlagState && b.ref in draftFlagState) draftFlagState[b.ref] = false;
  if (editReplay) {
    // the replay prices the saved lines as they were: swap the forbidden line for the allowed one
    const lines = (bomData || []).filter(r => !r.is_body_option && r.rule_class && r.rule_class.panel === panel);
    const excl = new Set((editReplay.userExcluded || []).map(Number));
    lines.forEach(r => {
      if (r.rule_class.insulation === ins) excl.add(+r.id);
      else if (!r.rule_forbidden && ok.length === 1) excl.delete(+r.id);
    });
    editReplay.userExcluded = [...excl];
  }
  if (ok.length === 1) {
    bodyOptionSelections[String(ok[0].id)] = true;
    if (prevT > 0 && !(Number(ok[0].variable_value) > 0)) {
      _setQuoteVar(ok[0], prevT);
      _pinBodyVar(ok[0], prevT);
    }
    await _applyInsulationCopyZero(ok[0].id);     // the click path: carries the thickness, zeroes the forbidden side
  }
  bad.forEach(r => { _setQuoteVar(r, 0); _pinBodyVar(r, 0); });
  saveBodyOptSel();
  renderBodyOptions(bomData);
  refreshBomDisplay();
  scheduleCalc();
}

// ── WO v1.39.10 — the GENERAL insulation invariant (Michael, 2 Jul) ─────────
// A checked EPS/PU radio OWNS its pair's thickness: selected side = T,
// sibling = 0 — for EVERY insulation pair (FRONT / SIDES / ROOF / FLOOR and
// the rear doors), not only the rear-door both-zero case below. Template data
// can disagree with the seeded selection (e.g. the configurator draft selects
// EPS while the imported thickness sits on the PU cell) — the click-time
// carry (_applyInsulationCopyZero) never ran for those, so a fresh load
// showed "FRONT EPS (0.000) selected · FRONT PU (0.060)". Heal at the render
// chokepoint, exactly like the rear-door heal: carry the stranded sibling
// value onto the selected side (a both-nonzero pair keeps the SELECTED side's
// own value), zero the sibling. RT2 Part 1: on THIS quote only (its overlay) —
// it used to PUT the heal into the Body Template on every render, from the
// opening browser's remembered radios. In-memory mutation is synchronous, so
// the warning pass in this same render already sees the healed pairs;
// idempotence (a valid pair yields no fix) is what stops the repaint
// recursion, the busy flag only suppresses re-entry until the repaint.
let _insInvariantBusy = false;
function _enforceInsulationInvariant() {
  if (_insInvariantBusy) return;
  const seen = new Set();
  const fixes = [];
  for (const r of (bomData || [])) {
    if (!r || !r.is_body_option) continue;
    const key = _boSubgroupKey(r);
    if (seen.has(key)) continue;
    seen.add(key);
    const pair = _insulationPairFor(r.id);
    if (!pair) continue;
    // Never-seeded pairs don't participate (mirror the rear-door NULL guard):
    // don't invent template data on mere page load.
    if (pair.eps.variable_value == null && pair.pu.variable_value == null) continue;
    // The RADIO is the source of truth. No (or an ambiguous double) selection
    // → nothing is quoted for this pair; the both-zero warning owns that case.
    const epsSel = !!bodyOptionSelections[String(pair.eps.id)];
    const puSel  = !!bodyOptionSelections[String(pair.pu.id)];
    if (epsSel === puSel) continue;
    // Rear-door pairs: only the QUOTED door participates here — the
    // non-quoted door is the door machinery's business (it must end 0/0,
    // never gain thickness from a stale radio).
    const grp = pair.eps.body_option_group;
    if (_DRDSR_TOGGLE_GROUPS.includes(grp) && _selectedRearDoor() !== grp) continue;
    const selected = epsSel ? pair.eps : pair.pu;
    const other    = epsSel ? pair.pu  : pair.eps;
    const sv = Number(selected.variable_value) || 0;
    const ov = Number(other.variable_value) || 0;
    if (sv > 0 && ov <= 0) continue;   // invariant holds
    // T: the selected side's own value wins when present; else carry the
    // sibling's stranded value; else (both zero) only the quoted rear door
    // gets the invented default — other pairs stay for the both-zero warning.
    let T = sv > 0 ? sv : ov;
    if (T <= 0) {
      if (_DRDSR_TOGGLE_GROUPS.includes(grp)) {
        // RT2 — a quote's door carry is no longer persisted, so a fresh quote
        // on the door the template does NOT carry starts both-zero here. Take
        // the rear-door thickness the template gives the OTHER door (the door
        // machinery zeroes that door next), else the 0.06 m default — exactly
        // what a door-type click carries. The radio keeps the side.
        const otherDoor = _doorActiveCell(_doorInsulationPair(grp === 'DRD' ? 'SRD' : 'DRD'));
        T = otherDoor ? otherDoor.T : DEFAULT_REAR_DOOR_THICKNESS_M;
      } else continue;
    }
    fixes.push({ selected, other, T });
  }
  if (!fixes.length) return;
  for (const f of fixes) {
    _setQuoteVar(f.selected, f.T);
    _setQuoteVar(f.other, 0);
  }
  // In memory, this quote only — and silent: it now runs on every open, so a
  // toast would fire for every body whose template disagrees with the radios.
  _insInvariantBusy = true;
  Promise.resolve().then(() => {
    _insInvariantBusy = false;
    renderBodyOptions(bomData);   // repaint labels (healed pairs yield no fix → no re-heal)
    refreshBomDisplay();
    scheduleCalc();
  });
}

// The quoted rear door must always carry a non-zero insulation thickness on
// exactly one side (BA briefing 2026-06-30 §2: one of the four
// (DRD|SRD)×(EPS|PU) cells holds T, the other three are 0). Template data can
// violate this at load time — the carry only runs on door-type CLICKS, and a
// past DRD→SRD switch zeroes the other door in the shared template while the
// configurator draft keeps its own default door, so the next fresh load
// renders a selected door at 0/0. When a render surfaces that state, run the
// same carry a door-type click performs (thickness comes from the other door,
// else the 0.06 m default) on THIS quote (RT2), and repaint. _carryRearDoorThickness
// mutates bomData synchronously before its first await, so the
// validateInsulationPairs pass that follows in renderBodyOptions already sees
// the healed pair — the both-zero warning never paints.
let _rearDoorHealBusy = false;
function _enforceRearDoorInvariant() {
  if (_rearDoorHealBusy) return;
  const door = _selectedRearDoor();
  if (!door) return;
  const pair = _doorInsulationPair(door);
  if (!pair || _doorActiveCell(pair)) return;   // no rear-door pair, or already valid
  // Only thickness-bearing pairs participate (mirrors _applyInsulationCopyZero):
  // a never-seeded NULL/NULL pair means the body doesn't use the rear-door
  // thickness mechanism — don't invent template data on mere page load.
  if (pair.eps.variable_value == null && pair.pu.variable_value == null) return;
  _rearDoorHealBusy = true;
  _carryRearDoorThickness(door, door === 'DRD' ? 'SRD' : 'DRD')
    .catch(() => { /* writes are non-fatal; in-memory state is already healed */ })
    .then(() => {
      _rearDoorHealBusy = false;
      renderBodyOptions(bomData);   // repaint radios + thickness (pair now valid → no re-heal)
      refreshBomDisplay();
      scheduleCalc();
    });
}

function _renderBodyOptionsInner(bomItems) {
  const section = document.getElementById('body-options-section');
  const list    = document.getElementById('body-options-list');
  if (!section || !list) return;

  // v2 tree path: prefer the settings-page draft (visual-body-configurator-ui)
  // when one exists for this trailer, then fall back to the server-backed old
  // configurator tree. Legacy flat renderer runs for non-v2 trailers.
  const tidVal0 = document.getElementById('trailer-select')?.value;
  const trailerInfo0 = tidVal0 ? trailerDefaults[+tidVal0] : null;
  if (trailerInfo0 && trailerInfo0.configurator_v2) {
    const _settingsDraft = _readSettingsDraft(+tidVal0);
    if (_settingsDraft && renderBodyOptionsFromDraft(_settingsDraft, +tidVal0)) return;
    if (configuratorTree) { renderBodyOptionsTree(configuratorTree); return; }
  }

  let opts = bomItems.filter(it => it.is_body_option);
  if (!opts.length) { section.style.display = 'none'; return; }

  // v2 dedup: when a body type is on configurator_v2, the configurator has
  // (or will have) reorganised masters into gates + bundles. The legacy
  // BODY OPTIONS group often still has stale duplicates of the same material
  // (e.g. "24MM WISA TRANS FLOOR" lives both as a legacy flag AND as a
  // FLOOR TYPE gate option). Hide the dead legacy copies — keep the one with
  // selection_group set (= it's in a real gate/bundle).
  const tidVal = document.getElementById('trailer-select')?.value;
  const trailerInfo = tidVal ? trailerDefaults[+tidVal] : null;
  if (trailerInfo && trailerInfo.configurator_v2) {
    // v2: drop legacy "BODY OPTIONS" / DRD / SRD groups entirely — only show
    // masters that live in a user-created configurator gate. The configurator
    // is authoritative for v2 trailers; legacy import buckets and DRD/SRD
    // toggles are pre-v2 mechanisms that no longer apply.
    const isLegacyGroup = (it) => {
      const grp = (it.body_option_group || '').toUpperCase();
      return grp === 'BODY OPTIONS' || grp === 'DRD' || grp === 'SRD' || grp === 'MISC' || grp === '';
    };
    opts = opts.filter(it => !isLegacyGroup(it));
    // Dedup any remaining duplicate names (shouldn't happen post-filter, but safe).
    const byName = new Map();
    opts.forEach(it => {
      const existing = byName.get(it.material_name);
      if (!existing) byName.set(it.material_name, it);
    });
    opts = [...byName.values()];
  }

  // ── Seed + group ─────────────────────────────────────────────────────────
  const groups     = {};
  const groupOrder = [];
  const subgroupOrders = {};

  // Track which display labels came from the synthetic 'MISC' fallback so
  // the rename pencil can pass an empty old_name (meaning IS NULL OR '').
  const groupRawValue = {};   // display label -> raw body_option_group value (or '' for placeholder)
  opts.forEach(it => {
    const raw = it.body_option_group || '';
    const grp = raw || 'MISC';
    if (!(grp in groupRawValue)) groupRawValue[grp] = raw;
    const sub = it.body_option_subgroup || '';
    if (!groups[grp]) { groups[grp] = {}; groupOrder.push(grp); subgroupOrders[grp] = []; }
    if (!groups[grp][sub]) { groups[grp][sub] = []; subgroupOrders[grp].push(sub); }
    groups[grp][sub].push(it);
    if (!(String(it.id) in bodyOptionSelections)) {
      bodyOptionSelections[String(it.id)] = !!it.body_option_default;
    }
  });

  // Purge any stale true-values for DRD/SRD groups that are currently toggled OFF
  // (can happen when restoring from localStorage with a different toggle state)
  _DRDSR_TOGGLE_GROUPS.forEach(grp => {
    if (!drdSrdEnabled[grp] && groups[grp]) {
      Object.values(groups[grp]).flat().forEach(it => {
        bodyOptionSelections[String(it.id)] = false;
      });
    }
  });

  // ── Enforce radio constraint within each sub-group (only when group is ON) ─
  // Items with no subgroup (sub === '') are independent checkboxes — skip enforcement.
  // For v2 trailers the source of truth is selection_mode / selection_group on
  // each master, NOT the legacy subgroup STRING. Treat a subgroup as a real
  // mutex radio set only when every master in it is selection_mode='single'.
  // Mixed (tick + radio) or all-tick subgroups stay independent ticks — no
  // auto-select, no forcing-one-on.
  const _isV2trailer = !!(trailerInfo && trailerInfo.configurator_v2);
  groupOrder.forEach(grp => {
    const grpOn = _DRDSR_TOGGLE_GROUPS.includes(grp) ? !!drdSrdEnabled[grp] : true;
    subgroupOrders[grp].forEach(sub => {
      if (!sub) return;  // no subgroup → independent checkboxes, no radio constraint
      const its = groups[grp][sub];
      if (its.length <= 1) return;
      if (_isV2trailer) {
        const allSingle = its.every(it => (it.selection_mode || '').toLowerCase() === 'single');
        if (!allSingle) return;  // tick / mixed → independent, skip mutex enforcement
      }
      let found = false;
      its.forEach(it => {
        if (bodyOptionSelections[String(it.id)]) {
          if (found) bodyOptionSelections[String(it.id)] = false;
          else found = true;
        }
      });
      // Seed a default only when group is active (toggle ON); don't auto-select when OFF
      if (!found && grpOn) bodyOptionSelections[String(its[0].id)] = true;
    });
  });

  // ── Render ────────────────────────────────────────────────────────────────
  const chkStyle = 'accent-color:var(--blue);width:13px;height:13px;cursor:pointer';
  const lblStyle = 'display:flex;align-items:center;gap:6px;cursor:pointer;user-select:none;margin-bottom:3px;font-size:12px';

  // Inline-switch pill CSS
  const swStyle = [
    'position:relative;display:inline-block;width:36px;height:20px;flex-shrink:0',
    'input{opacity:0;width:0;height:0;position:absolute}',
  ].join('');
  const sliderBase = 'position:absolute;inset:0;border-radius:20px;transition:background .2s;cursor:pointer';

  function optLabel(it, inputHtml, extraLabelStyle) {
    // Body-option rows are now Body Variables — show their metric value, not a price.
    // The value is click-to-edit; saves via PUT /api/bom/{id}.
    // v1.44.2 — EPS/PU pair rows render the span even when variable_value is
    // NULL (shown as 0.000): missing thickness must be loud + editable.
    const tail = (it.variable_value != null || _isInsulationPairMember(it))
      ? ` <span class="bv-edit" data-bom-id="${it.id}" data-name="${escHtml(it.material_name)}"
          style="color:#58a6ff;font-size:10px;cursor:pointer;border-bottom:1px dotted #388bfd"
          title="Click to edit — referenced in formulas as {${escHtml(it.material_name)}}"
          onclick="event.preventDefault();event.stopPropagation();editBodyVariable(this)">(${Number(it.variable_value || 0).toFixed(3)} m)</span>`
      : (it.price > 0 ? ` <span style="color:var(--text-dim);font-size:10px">(${fmt(it.price)})</span>` : '');
    return `<label style="${lblStyle}${extraLabelStyle || ''}">${inputHtml}<span>${escHtml(it.material_name)}${tail}</span></label>`;
  }

  let html = '';
  groupOrder.forEach(grp => {
    const isDrdSrd = _DRDSR_TOGGLE_GROUPS.includes(grp);
    const grpOn    = isDrdSrd ? !!drdSrdEnabled[grp] : true;
    const grpId    = `drd-srd-${grp}`;

    html += `<div style="margin-bottom:12px">`;

    if (isDrdSrd) {
      // ── Master ON/OFF toggle pill ──
      const bg     = grpOn ? 'var(--blue)' : '#888';
      const thumbX = grpOn ? '18px' : '2px';
      const renameDrdSrd = (typeof isAdmin !== 'undefined' && isAdmin)
        ? ` <span class="bo-grp-edit"
              data-old-name="${escHtml(groupRawValue[grp] || '')}"
              data-display-name="${escHtml(grp)}"
              title="Rename this group on this trailer"
              onclick="event.preventDefault();event.stopPropagation();renameBodyOptionGroup(this)"
              style="margin-left:6px;opacity:.4;font-size:11px;cursor:pointer">✎</span>`
        : '';
      html += `<label style="display:flex;align-items:center;gap:8px;cursor:pointer;user-select:none;margin-bottom:6px">
        <span style="${swStyle}">
          <input type="checkbox" id="${grpId}" ${grpOn ? 'checked' : ''}
            onchange="onDrdSrdToggle('${grp}', this.checked)" />
          <span style="${sliderBase};background:${bg}">
            <span style="position:absolute;top:2px;left:${thumbX};width:16px;height:16px;border-radius:50%;background:#fff;transition:left .2s;pointer-events:none"></span>
          </span>
        </span>
        <span style="font-size:12px;font-weight:600;letter-spacing:0.5px">${escHtml(grp)}${renameDrdSrd}</span>
      </label>`;

      if (!grpOn) {
        html += `</div>`;
        return;   // don't render EPS/PU options when toggle is OFF
      }
    } else {
      const renameBtn = (typeof isAdmin !== 'undefined' && isAdmin)
        ? ` <span class="bo-grp-edit"
              data-old-name="${escHtml(groupRawValue[grp] || '')}"
              data-display-name="${escHtml(grp)}"
              title="Rename this group on this trailer"
              onclick="event.preventDefault();event.stopPropagation();renameBodyOptionGroup(this)"
              style="margin-left:6px;opacity:.5;font-size:11px;cursor:pointer">✎</span>`
        : '';
      html += `<div style="font-size:10px;color:var(--text-dim);letter-spacing:0.5px;margin-bottom:4px;text-transform:uppercase">${escHtml(grp)}${renameBtn}</div>`;
    }

    subgroupOrders[grp].forEach(sub => {
      const its     = groups[grp][sub];
      const isRadio = its.length > 1 && !!sub;  // no subgroup → always checkboxes
      const gkey    = escHtml(_boSubgroupKey(its[0]));

      if (sub) {
        html += `<div style="margin-top:5px;font-size:10px;color:var(--text-dim);margin-bottom:2px">${escHtml(sub)}</div>`;
      }

      its.forEach(it => {
        // Skip the body-option row that IS the DRD/SRD master toggle —
        // the pill above already represents it, so rendering it again as
        // a child checkbox is redundant. Only fires when the row's
        // material_name matches the group name (DRD or SRD), so any
        // actual variants under those groups would still render.
        // We also keep bodyOptionSelections in sync with the pill state
        // here — without the visible checkbox, this is the only place
        // the master row's selection state stays current. The server's
        // filter at /api/calculate reads body_option_selections to build
        // selected_opt_groups, which in turn drives the section-level
        // gate; if these drift, DRD-section items disappear even when
        // the pill is on.
        if (isDrdSrd && it.material_name === grp) {
          bodyOptionSelections[String(it.id)] = !!drdSrdEnabled[grp];
          return;
        }
        const bid    = String(it.id);
        const sel    = bodyOptionSelections[bid] ? 'checked' : '';
        const isEps  = (it.material_name || '').toUpperCase().includes('EPS');
        const accent = isEps ? 'var(--orange)' : 'var(--blue)';
        const iStyle = `accent-color:${accent};width:13px;height:13px;cursor:pointer`;
        if (isRadio) {
          html += optLabel(it,
            `<input type="radio" name="bo-radio-${escHtml(grp)}-${escHtml(sub)}"
               data-bom-id="${bid}" data-group-key="${gkey}"
               style="${iStyle}" ${sel}
               onchange="onBodyOptRadioChange('${bid}','${gkey}')" />`
          );
        } else {
          html += optLabel(it,
            `<input type="checkbox" data-bom-id="${bid}"
               style="${iStyle}" ${sel}
               onchange="onBodyOptToggleChange(this)" />`
          );
        }
      });
    });

    html += `</div>`;
  });

  list.innerHTML = html;
  section.style.display = '';
}

// ── Collapse-all helpers ──────────────────────────────────────────────────────
function _calcSyncCheckbox() {
  // Keeps the Expand/Collapse-all toggle label in sync with section state.
  const txt = document.getElementById('bom-collapse-txt');
  if (!txt) return;
  const hdrs = document.querySelectorAll('.calc-grp-hdr');
  if (!hdrs.length) return;
  const allCollapsed = [...hdrs].every(h => h.classList.contains('collapsed'));
  txt.textContent = allCollapsed ? 'Expand all' : 'Collapse all';
}

function calcBomCollapseAll(collapse) {
  // Post-calc table groups
  const calcKey   = _calcCollapseKey();
  const calcState = {};
  document.querySelectorAll('.calc-grp-hdr').forEach(hdr => {
    const id     = hdr.dataset.catId;
    const rows   = document.querySelectorAll(`.calc-grp-row[data-cat-group="${id}"]`);
    const arrow  = hdr.querySelector('.grp-chevron');
    const hdrsub = hdr.querySelector('.calc-hdr-sub');
    hdr.classList.toggle('collapsed', collapse);
    arrow.textContent = collapse ? '▶' : '▼';
    rows.forEach(r => r.style.display = collapse ? 'none' : '');
    hdrsub.style.display = collapse ? '' : 'none';
    calcState[id] = collapse;
  });
  localStorage.setItem(calcKey, JSON.stringify(calcState));

  // Pre-calc card groups
  const preKey   = _bomCollapseKey();
  const preState = {};
  document.querySelectorAll('.parts-group-title').forEach((title, i) => {
    const gid  = 'pg' + i;
    const body = title.nextElementSibling;
    const arrow = title.querySelector('.grp-chevron');
    if (body) body.style.display = collapse ? 'none' : '';
    if (arrow) arrow.textContent = collapse ? '▶' : '▼';
    preState[gid] = collapse;
  });
  localStorage.setItem(preKey, JSON.stringify(preState));
}

// One-click Expand-all / Collapse-all toggle (label reflects the next action).
function calcBomToggleAll() {
  const hdrs = document.querySelectorAll('.calc-grp-hdr');
  const anyOpen = [...hdrs].some(h => !h.classList.contains('collapsed'));
  calcBomCollapseAll(anyOpen);   // any open → collapse all; all closed → expand all
  _calcSyncCheckbox();
}

// ── Pre-calc BOM panel collapse ───────────────────────────────────────────────
function _bomCollapseKey() {
  const tid = document.getElementById('trailer-select')?.value || '0';
  return 'bom-pre-collapse-' + tid;
}
function toggleGroup(el, catId) {
  const body  = el.nextElementSibling;
  const arrow = el.querySelector('.grp-chevron');
  const open  = body.style.display !== 'none';
  body.style.display = open ? 'none' : '';
  arrow.textContent  = open ? '▶' : '▼';
  if (catId !== undefined) {
    const state = JSON.parse(localStorage.getItem(_bomCollapseKey()) || '{}');
    state[catId] = open;   // true = collapsed
    localStorage.setItem(_bomCollapseKey(), JSON.stringify(state));
  }
}

// ── Post-calc BOM table collapse ──────────────────────────────────────────────
function _calcCollapseKey() {
  const tid = document.getElementById('trailer-select')?.value || '0';
  return 'bom-calc-collapse-' + tid;
}
function toggleCalcGroup(id) {
  const hdr    = document.querySelector(`.calc-grp-hdr[data-cat-id="${id}"]`);
  const rows   = document.querySelectorAll(`.calc-grp-row[data-cat-group="${id}"]`);
  const arrow  = hdr.querySelector('.grp-chevron');
  const hdrsub = hdr.querySelector('.calc-hdr-sub');
  const collapse = !hdr.classList.contains('collapsed');

  hdr.classList.toggle('collapsed', collapse);
  arrow.textContent = collapse ? '▶' : '▼';
  rows.forEach(r => r.style.display = collapse ? 'none' : '');
  hdrsub.style.display = collapse ? '' : 'none';

  if (!collapse) {
    const catName = hdr.dataset.catName;
    if (catName) try { sessionStorage.setItem('focusedBomSection', catName); } catch(_) {}
  }

  const state = JSON.parse(localStorage.getItem(_calcCollapseKey()) || '{}');
  state[id] = collapse;
  localStorage.setItem(_calcCollapseKey(), JSON.stringify(state));
  _calcSyncCheckbox();
}

function catTagPlain(cat) {
  const map = {
    'Steel': '🔩', 'Stainless Steel': '🔩', 'Aluminium': '⬡',
    'Resins & Adhesives': '🧴', 'Plywood & Timber': '🪵',
    'Rubber': '⬤', 'Paint & Consumables': '🎨',
    'Electrical': '⚡', 'Hardware & Fittings': '🔧',
    'Axles & Suspension': '⚙', 'Tyres & Rims': '○',
  };
  return map[cat] || '◆';
}

// RT8 — the live payload (today's template, today's prices, this screen's option state), as /api/calculate and
// /api/approve read it. Split out of runCalc so the re-price preview can build it over a DIFFERENT option state
// (_withOptionState) without touching the screen.
function _buildCalcPayload(tid) {
  // Build overrides as { "bomId": newPrice }; reasons sent in parallel map.
  const overridesPayload = {};
  const reasonsPayload   = {};
  Object.entries(priceOverrides).forEach(([bid, o]) => {
    overridesPayload[bid] = o.newPrice;
    if (o.reason) reasonsPayload[bid] = o.reason;
  });

  // Build excluded BOM sections from radio-category selections in the settings draft.
  // Per the rules doc, category radio behavior is driven by category.selectionMode === 'radio'.
  // For each parent containing radio-mode categories, unselected siblings are excluded.
  // The category → owner-master resolution uses BOTH the section-name path (via the
  // configurator tree, rename-safe) AND the material-name path (legacy fallback) so
  // renaming a material doesn't strand the category.
  const draftExcludedSections = [];
  if (_draftFlagStateTrailer === +tid) {
    const _draft = _readSettingsDraft(+tid);
    if (_draft && _draft.nodes) {
      // Material-name fallback table.
      const midsByMaterialName = {};
      bomData.forEach(r => {
        if (!r.is_body_option) return;
        const k = (r.material_name || '').toUpperCase();
        if (!midsByMaterialName[k]) midsByMaterialName[k] = [];
        midsByMaterialName[k].push(String(r.id));
      });
      // Section-name → owner-master table from the configurator tree.
      const midsBySectionName = {};
      if (configuratorTree && configuratorTree.groups) {
        const visitOption = (opt) => {
          const m = /^opt-m(\d+)$/.exec(opt.id || '');
          const ownerId = m ? m[1] : null;
          (opt.sections || []).forEach(s => {
            const k = (s.name || '').toUpperCase();
            if (!k || !ownerId) return;
            if (!midsBySectionName[k]) midsBySectionName[k] = [];
            if (!midsBySectionName[k].includes(ownerId)) midsBySectionName[k].push(ownerId);
          });
          (opt.linkedFlagGroups || []).forEach(fg => (fg.options || []).forEach(visitOption));
        };
        configuratorTree.groups.forEach(g => {
          (g.options || []).forEach(visitOption);
          (g.sections || []).forEach(s => {
            const k = (s.name || '').toUpperCase();
            const ownerId = s.bodyOptionMasterId != null ? String(s.bodyOptionMasterId) : null;
            if (!k || !ownerId) return;
            if (!midsBySectionName[k]) midsBySectionName[k] = [];
            if (!midsBySectionName[k].includes(ownerId)) midsBySectionName[k].push(ownerId);
          });
        });
      }
      // Group radio-mode categories by parent (so siblings form a radio group).
      const radioGroups = new Map();
      Object.values(_draft.nodes)
        .filter(n => n && n.type === 'category' && (n.selectionMode || 'container') === 'radio')
        .forEach(cat => {
          const key = String(cat.parentId || 'root');
          if (!radioGroups.has(key)) radioGroups.set(key, []);
          radioGroups.get(key).push(cat);
        });
      radioGroups.forEach((group, parentKey) => {
        const selectedMasterlessKey = draftCategoryRadioState[parentKey];
        group.forEach(cat => {
          if (!cat.sourceCategoryKey) return;
          const key = (cat.sourceCategoryKey || '').toUpperCase();
          const mids = [];
          (midsBySectionName[key] || []).forEach(m => { if (!mids.includes(m)) mids.push(m); });
          (midsByMaterialName[key] || []).forEach(m => { if (!mids.includes(m)) mids.push(m); });
          // "on" if any matching master is selected OR if this category is the
          // group's masterless-radio winner (tracked by sourceCategoryKey).
          let isOn = mids.some(mid => !!bodyOptionSelections[mid]);
          if (!isOn && !mids.length && selectedMasterlessKey === cat.sourceCategoryKey) {
            isOn = true;
          }
          if (!isOn) draftExcludedSections.push(cat.sourceCategoryKey);
        });
      });

      // Masterless TICKBOX categories: when off, their section must be excluded.
      // (Master-bearing tickboxes are already covered via bodyOptionSelections above.)
      Object.values(_draft.nodes)
        .filter(n => n && n.type === 'category' && (n.selectionMode || 'container') === 'tickbox')
        .forEach(cat => {
          if (!cat.sourceCategoryKey) return;
          const key = (cat.sourceCategoryKey || '').toUpperCase();
          const hasMaster = (midsBySectionName[key] || []).length > 0 ||
                            (midsByMaterialName[key] || []).length > 0;
          if (hasMaster) return; // master-bearing: bodyOptionSelections already gates it
          // Masterless tickbox: excluded when draftMasterlessCatState says off.
          if (!draftMasterlessCatState[cat.sourceCategoryKey]) {
            draftExcludedSections.push(cat.sourceCategoryKey);
          }
        });

      // Categories sitting inside an OFF radio/tickbox FOLDER: exclude their
      // section. The radio/tickbox passes above only catch categories whose
      // OWN selectionMode is radio/tickbox — a plain 'container' category
      // inside an off radio folder (e.g. the DRD DOORS / SRD DOORS door-type
      // folders) is otherwise missed: an off folder only zeroes
      // bodyOptionSelections for master-BEARING descendants, and these door
      // sections have no owning master.
      const _folderActive = (f) => (f.id in draftFolderState)
        ? !!draftFolderState[f.id]
        : Number(f.folderValue) === 1;
      Object.values(_draft.nodes)
        .filter(n => n && n.type === 'category' && n.sourceCategoryKey)
        .forEach(cat => {
          let pid = cat.parentId;
          while (pid) {
            const par = _draft.nodes[pid];
            if (!par) break;
            if (par.type === 'folder') {
              const m = par.folderMode || 'container';
              if ((m === 'radio' || m === 'tickbox') && !_folderActive(par)) {
                draftExcludedSections.push(cat.sourceCategoryKey);
                break;
              }
            }
            pid = par.parentId;
          }
        });
    }
  }
  const excludedCats = draftExcludedSections.length ? draftExcludedSections : undefined;

  // Build flag_overrides as a UNION of every alias each ON flag could be
  // referenced by in a per-item condition: label, flagBindingName, and the
  // bound master's current material name. This way a condition written against
  // any one of those names (e.g. "18MM = Y" against a flag labelled 18MM but
  // bound to a master named "18 MM WISA TRANS FLOOR") still resolves.
  // Mirrors the user's design rule: the rule lives on the item; toggling the
  // flag flips that item regardless of which alias the rule names.
  const flagOverridesPayload = {};
  if (_draftFlagStateTrailer === +tid) {
    const _draft = _readSettingsDraft(+tid);
    if (_draft && _draft.nodes) {
      Object.values(_draft.nodes).filter(n => n && n.type === 'flag').forEach(n => {
        const aliases = new Set();
        if (n.label) aliases.add(String(n.label));
        if (n.flagBindingName) aliases.add(String(n.flagBindingName));
        if (n.flagBindingId) {
          const row = bomData.find(r => r.id === Number(n.flagBindingId));
          if (row && row.material_name) aliases.add(String(row.material_name));
        }
        // Determine on/off: bound flags via bodyOptionSelections, unbound via draftFlagState.
        let on = false;
        if (n.flagBindingId) {
          on = !!bodyOptionSelections[String(n.flagBindingId)];
        } else {
          const k = n.flagBindingName || n.label || '';
          on = !!draftFlagState[k];
        }
        aliases.forEach(name => {
          // Don't downgrade an existing "on" to "off" if another alias already set it on.
          if (on) flagOverridesPayload[name] = true;
          else if (!(name in flagOverridesPayload)) flagOverridesPayload[name] = false;
        });
      });
    }
    // Also fold in any names from draftFlagState that we didn't already cover
    // (defensive: keeps legacy unbound-only flows working).
    Object.entries(draftFlagState).forEach(([name, on]) => {
      if (on && !(name in flagOverridesPayload)) flagOverridesPayload[name] = true;
    });
  }

  // v1.53 — name-only flag thicknesses ride the EXISTING name-keyed
  // body_variable_overrides channel (the server overlays it onto the formula
  // context on every calc — _apply_body_variable_overrides). Only names some
  // formula on this body references are sent; edit-replay overrides win on
  // key collision so a reopened quote still reproduces its saved figures.
  const flagVarsPayload = {};
  if (_draftFlagStateTrailer === +tid) {
    // Send EVERY wired draft-flag name, with an EXPLICIT 0 when unset — an
    // unset pair token ({X EPS} while PU is the quoted side) is a defined
    // state, not an unknown, so the engine must not flag it as a calculation
    // error. Only names the draft declares are sent, and never a name that is
    // a MASTER body variable on this body (v1.53.1 — _draftFlagVariables
    // excludes them: master-bound flags carry the BOM row's own name, and a
    // zero here overlaid its real variable_value). Genuine formula typos
    // still surface through the unknown-token warning.
    const wired = _wiredFlagVarNames(bomData);
    _draftFlagVariables().forEach(f => {
      if (wired.has(f.name.trim().toUpperCase())) flagVarsPayload[f.name] = f.value;
    });
  }

  // Optional-section exclusions (EXTRAS / OPTIONAL EXTRAS). The per-row excl
  // set is keyed by trailer_id in localStorage so it survives body-type
  // switches — read it directly rather than filtering through lastResult.items,
  // which would be wrong (or stale) after the user changes body types.
  // The backend default-excludes any optional section whose id is NOT in
  // optional_sections_enabled, so we don't need to expand section-disabled
  // rows into user_excluded_bom_ids here.
  const _optExcl = (window.OptionalSections && tid)
    ? [...window.OptionalSections.loadRowExcl(+tid, 'c1')]
    : [];
  const _optEnabledIds = (window.OptionalSections && tid)
    ? [...window.OptionalSections.loadEnabled(+tid)]
    : [];

  // RT2 Part 1 — THIS quote's own thicknesses (door carry, EPS/PU copy, heals,
  // typed / pasted values), by material name. The template is never written,
  // so this is the only way a quote's door or insulation reaches its price.
  // Edit pins still win on collision: a reopened quote reproduces its saved figures.
  const quoteVarsPayload = (quoteVarTrailer === String(tid)) ? _quoteVarsPayload() : {};

  const payload = {
    trailer_type_id: +tid,
    dimensions: getDims(),
    profit_margin: +document.getElementById('f-margin').value || 0,
    overrides: overridesPayload,
    override_reasons: reasonsPayload,
    chassis: getChassisSelection(),
    body_option_selections: Object.keys(bodyOptionSelections).length ? bodyOptionSelections : undefined,
    insulation_foam: insulationFoam,   // v1.51 — 32D (default) or 4G
    excluded_categories: excludedCats,
    flag_overrides: Object.keys(flagOverridesPayload).length ? flagOverridesPayload : undefined,
    user_excluded_bom_ids: _optExcl,
    optional_sections_enabled: _optEnabledIds,
    body_variable_overrides: (Object.keys(flagVarsPayload).length || Object.keys(quoteVarsPayload).length
                              || (editBodyVarOverrides && Object.keys(editBodyVarOverrides).length))
      ? { ...flagVarsPayload, ...quoteVarsPayload, ...(editBodyVarOverrides || {}) } : undefined,
    // v1.47 — free-hand OPTIONAL EXTRAS. Omitted entirely when there are none,
    // so a costing without them sends exactly the pre-v1.47 payload.
    free_hand_lines: freeHandLines.length ? freeHandLines.map(_fhWireLine) : undefined,
  };
  // RT13 — quantities set for this quote. Omitted when there are none, so such a costing sends the payload it sent
  // before RT13.
  const _qo = _qtyOverridesPayload();
  if (Object.keys(_qo.qty).length) {
    payload.qty_overrides = _qo.qty;
    payload.qty_override_reasons = _qo.why;
  }

  // Edit-replay (legacy records with no snapshot): reproduce the saved result
  // exactly — include only the saved-included rows with their saved formulas, and
  // use the saved unit prices as the baseline with any user price edits on top.
  if (editReplay) {
    payload.include_all_items        = true;
    payload.user_excluded_bom_ids    = editReplay.userExcluded;
    payload.optional_sections_enabled = editReplay.optionalEnabled;
    payload.formula_overrides        = editReplay.formulaOverrides;
    payload.excluded_categories      = undefined;
    payload.body_option_selections   = undefined;
    payload.flag_overrides           = undefined;
    payload.overrides                = { ...editReplay.savedPrices, ...overridesPayload };
  }
  return payload;
}

// RT8 — the FROZEN payload: what the user may change at saved prices. The server loads the stored record itself
// and replays its saved lines; no option, flag, thickness, foam grade or chassis rides this (they are locked).
function _buildFrozenPayload(tid) {
  const overridesPayload = {};
  const reasonsPayload   = {};
  Object.entries(priceOverrides).forEach(([bid, o]) => {
    overridesPayload[bid] = o.newPrice;
    if (o.reason) reasonsPayload[bid] = o.reason;
  });
  return {
    frozen_record_id: frozen.recordId,
    trailer_type_id: +tid,
    dimensions: getDims(),
    profit_margin: +document.getElementById('f-margin').value || 0,
    overrides: overridesPayload,
    override_reasons: reasonsPayload,
    user_excluded_bom_ids: (window.OptionalSections && tid) ? [...window.OptionalSections.loadRowExcl(+tid, 'c1')] : [],
    optional_sections_enabled: (window.OptionalSections && tid) ? [...window.OptionalSections.loadEnabled(+tid)] : [],
    free_hand_lines: freeHandLines.length ? freeHandLines.map(_fhWireLine) : undefined,
    // RT13 — ALWAYS sent on a saved quote ({} included): the payload is the authority, so a quantity the user
    // reverted goes back to the saved formula's (a page without the key keeps the saved quantities)
    qty_overrides: _qtyOverridesPayload().qty,
    qty_override_reasons: _qtyOverridesPayload().why,
  };
}

async function runCalc() {
  // RT8 — while a saved quote is being opened, no calculation may start: the saved copy is what the user sees.
  if (_calcSuspended) return;
  const tid = document.getElementById('trailer-select').value;
  // v1.47 — the REPAIRS surface has its own calculate path (no dimensions, no
  // BOM). Everything below assumes a body type.
  if (repairMode) { await runRepairCalc(); return; }
  if (!tid) return;
  if (!validateDims()) {
    toast('Fix the highlighted fields before calculating', 'warn');
    return;
  }
  clearValidation();

  // RT8 (E3) — a generation counter: a result that started before a newer calculation (or a save) is dropped,
  // whatever order the responses land in. Every writer of lastResult takes a generation.
  const gen = ++_calcGen;
  lastCalcPayload = frozen ? _buildFrozenPayload(tid) : _buildCalcPayload(tid);
  if (repricedFrom) lastCalcPayload.repriced_from_record_id = repricedFrom.recordId;

  const status = document.getElementById('calc-status');
  document.getElementById('approve-btn').disabled = true;
  status.innerHTML = '<span class="spinner spinner-sm"></span> Calculating…';
  try {
    const _sent = lastCalcPayload;
    const result = await api('POST', '/api/calculate', _sent);
    if (gen !== _calcGen) return;   // stale: a newer calculation owns the screen
    lastResult = result;
    lastResultPayload = _sent;
    lastBodyVars   = result.body_variables           || {};
    lastFormulaLib = result.formula_library_resolved || {};
    lastGlobalVars = result.global_variables         || {};
    _publishHelpContext(result);  // exposes liveResult + body for the AI Help chat
    renderSummary(result);
    renderBOMWithCosts(result.items, bomData);
    renderRuleBreaches(result.rule_breaches);          // RT6 — calculate WARNS (red, under the note, with Remove)
    renderRuleUnclassified(result.rule_unclassified);  // RT6 — admins: choices the rule cannot read
    _setDisabled('approve-btn', false);   // v1.49 - routes through the saved-once gate
    status.textContent = '';
    saveLastSession();
    // v1.45 — the mark action needs a computed result; the drift verdict is
    // recomputed on every pass. Both are display-only and never block the calc.
    const _vrefBtn = document.getElementById('vref-mark-btn');
    if (_vrefBtn) _vrefBtn.disabled = false;
    checkValidatedReferenceDrift();
    // Scroll back to a specific BOM row if requested (e.g. after formula edit)
    if (_scrollToBomId) {
      const target = document.querySelector(`[data-bom-id="${_scrollToBomId}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      _scrollToBomId = null;
    }
  } catch(e) {
    if (gen !== _calcGen) return;
    status.textContent = '';
    // RT8 — a frozen size change the saved copy cannot price (its formula library was not stored): the size goes
    // back to the saved one, the quote stays as saved, and the message names the way out (re-pricing).
    if (frozen && e && e.detail && e.detail.code === 'frozen_library_missing') {
      _frozenRevertInputs();
      toast(e.message, 'warn', 9000);
      return;
    }
    toast('Calculation failed: ' + e.message, 'error');
  }
}

let _pendingApproveBase = null;   // base payload waiting on user's dup choice

async function approveCosting() {
  if (!lastCalcPayload) { toast('Nothing to approve — select a trailer first', 'error'); return; }
  const customerId = document.getElementById('cust-select').value || null;
  const contactId  = document.getElementById('contact-select')?.value || null;
  const endUserId  = document.getElementById('end-user-select')?.value || null;

  _pendingApproveBase = {
    ...lastCalcPayload,
    customer_id: customerId ? +customerId : null,
    contact_id:  contactId  ? +contactId  : null,
    end_user_id: endUserId  ? +endUserId  : null,
  };

  // v1.50 P3 — refresh the repair's OWN fields from the surface at save time.
  // lastCalcPayload captures them at CALC time, but typing the type (or the
  // vehicle block, or a document header field) does not re-cost — deliberately,
  // v1.47: the type gates the SAVE, not the price. So a user who filled those
  // in AFTER the last line change was saving a STALE payload: the server
  // 422'd "Type of repair is required" against a form that plainly showed one.
  //
  // v1.52 — done HERE, ahead of the edit branch below. It used to sit after it,
  // so an EDITED repair skipped the refresh entirely: change its type, its
  // vehicle registration or its "Your contact" name and phone without touching
  // a line, press Overwrite, and the old values were saved back over the new.
  if (repairMode) {
    Object.assign(_pendingApproveBase, {
      repair_type: String(document.getElementById('f-repair-type')?.value || '').trim(),
      repair_scope: String(document.getElementById('f-repair-scope')?.value || '').trim() || null,
      ..._repairDocFields(),
      repair_vehicle: _readRepairVehicle(),
    });
  }

  // Editing an existing pending costing → ask whether to overwrite the original
  // record or save a new revision (the "validate the save" step). This replaces
  // the new-quote duplicate flow below.
  if (editingRecordId) {
    _pendingApproveBase.edit_record_id = editingRecordId;
    const idLabel = editingQuoteNumber || ('#' + editingRecordId);
    document.getElementById('edit-save-summary').innerHTML =
      `You are editing <strong style="color:var(--text-head)">${escHtml(idLabel)}</strong> · ${revLabel(editingVersion)}` +
      (_pendingApproveBase.customer_id ? '' : ' <span style="color:var(--text-dim)">(no customer linked)</span>');
    document.getElementById('edit-overwrite-ver').textContent = revLabel(editingVersion);
    // RT10 — the REV a new revision will get is the SERVER's (max over the chain, deleted rows included, + 1; the
    // save decides it again under the row lock). A repair is saved as a new repair quote (RULING_1 Q2 a): say so.
    const _nv = document.getElementById('edit-newver-label');
    if (_nv) _nv.innerHTML = repairMode
      ? '⊞ Save as a new repair quote'
      : `⊞ Save as new revision — <span id="edit-newver-ver">REV ${escHtml(String(editingChain.next_rev ?? editingVersion))}</span>`;
    // RT8 (ratified default 4) — a re-priced quote saves as a NEW REVISION only: Overwrite is not offered, so the
    // revision the customer received stays exactly as sent. The server refuses it too.
    const _ow = document.getElementById('edit-overwrite-btn');
    if (_ow) _ow.style.display = repricedFrom ? 'none' : '';
    const _rpNote = document.getElementById('edit-save-repriced-note');
    if (_rpNote) _rpNote.style.display = repricedFrom ? '' : 'none';
    document.getElementById('modal-edit-save').classList.remove('hidden');
    return;
  }

  // No customer → warn before saving
  if (!customerId) {
    document.getElementById('modal-no-customer').classList.remove('hidden');
    return;
  }

  // v1.47 — a repair is an independent job, not a revision of another repair.
  // Two repairs for one customer are two separate quotes, so the duplicate /
  // revision flow (which keys on customer + body type) is skipped: the server
  // saves every repair as version 1 with its own quote number. (Its own fields
  // were refreshed from the surface at the top of this function.)
  if (repairMode) {
    await _doApprove(null, null);
    return;
  }

  // Check for existing costings for this customer + trailer (all-time)
  try {
    const trailerId = _pendingApproveBase.trailer_type_id;
    const dup = await api('GET', `/api/check-duplicate?customer_id=${customerId}&trailer_type_id=${trailerId}`);
    if (dup.has_duplicate) {
      const custName = allCustomers.find(c => String(c.id) === String(customerId))?.name || 'this customer';
      const nq = (dup.quotes || []).length;
      document.getElementById('dup-message').innerHTML =
        `<strong style="color:var(--text-head)">${escHtml(custName)}</strong> already has
         ${nq} quote${nq !== 1 ? 's' : ''} for this body type. Save this as a revision of one of them, or as a new costing:`;
      // RT10 (RULING_1 Q1) — one row per QUOTE (its latest REV), with the revision button that names it: the
      // revision keeps that quote's number and the server issues the REV shown here
      document.getElementById('dup-quote-list').innerHTML = (dup.quotes || []).map(q => {
        const qn = q.quote_number || ('#' + q.latest_id);
        const many = q.revision_count > 1 ? ` · ${q.revision_count} revisions` : '';
        return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0">
          <span><strong style="font-family:var(--font-mono)">${escHtml(qn)} · REV ${+q.latest_rev}</strong>
            <span style="color:var(--text-dim)"> · latest · saved ${escHtml(q.saved_at || '—')}${many}</span></span>
          <button class="btn btn-outline btn-sm" data-testid="dup-revise-btn" onclick="approveWithAction('new_version', ${+q.latest_id})">⊞ Save as REV ${+q.next_rev} of ${escHtml(qn)}</button>
        </div>`;
      }).join('');
      // RT10 (RULING_1, G1) — Replace is a soft delete: name what it moves to Deleted before the click
      const doomed = (dup.records || []).map(r => r.label).filter(Boolean);
      document.getElementById('dup-replace-names').textContent = doomed.length
        ? `Replace moves ${doomed.length === 1 ? 'this costing' : 'these ' + doomed.length + ' costings'} to Deleted (restorable): ${doomed.join(', ')}.`
        : '';
      document.getElementById('modal-duplicate').classList.remove('hidden');
      return;
    }
  } catch(e) { /* non-fatal — proceed */ }

  await _doApprove(null, null);
}

// RT10 — `revisionOf` = the record id of the quote this costing revises (the duplicate modal's per-quote button):
// the revision keeps that quote's number; the server issues the REV.
async function approveWithAction(action, revisionOf) {
  closeModal('modal-duplicate');
  await _doApprove(action, action === 'new_version' ? (revisionOf || null) : null);
}

// Edit-mode Save: 'overwrite' updates the original record in place; 'new_version' saves the quote's next REV,
// always under its own number (RT10: the quote number is the chain).
async function editSaveAction(action) {
  closeModal('modal-edit-save');
  await _doApprove(action, null);
}

async function _doApprove(versionAction, revisionOf) {
  const btn      = document.getElementById('approve-btn');
  const doneBusy = showBusy(btn, 'Saving...');
  // Capture ratio at save time so the stored selling_price matches the calc panel total.
  const _ratioRaw = parseFloat(document.getElementById('f-ratio')?.value);
  const _ratioLbl = document.getElementById('f-ratio')?.selectedOptions?.[0]?.text || '';
  // RT8 (E3) — the save takes a generation too: a calculation still in flight when the user saved must not land on
  // top of the saved figures.
  ++_calcGen;
  clearTimeout(calcTimer);
  try {
    const result = await api('POST', '/api/approve', {
      ..._pendingApproveBase,
      version_action: versionAction,
      revision_of_record_id: revisionOf || undefined,   // RT10 — the server numbers the revision, under the row lock
      ratio_value: (!isNaN(_ratioRaw) && _ratioRaw > 0) ? _ratioRaw : null,
      ratio_label: _ratioLbl || null,
      ui_snapshot: _buildUiSnapshot(),
      discount_kind:  discountKind,
      discount_input: discountKind ? discountInput : null,
      ..._captureForPayload(),   // v1.52 — who this costing is FOR (absent without the control)
      // RT8 — a frozen save replays the saved lines on the server; a re-priced one saves as a new revision and
      // records the comparison; both must equal the screen to the cent (`screen`), else nothing is saved.
      frozen_record_id:         frozen ? frozen.recordId : undefined,
      repriced_from_record_id:  repricedFrom ? repricedFrom.recordId : undefined,
      new_options:              repricedFrom ? repricedFrom.newOptions : undefined,
      screen:                   (frozen || repricedFrom) ? _screenTotals() : undefined,
    });
    lastRecordId   = result.record_id;
    justSavedHere  = true;   // v1.49 rule 2 — arms the save-once gate + the line lock
    lastResult     = result;
    lastResultPayload = _pendingApproveBase;
    lastBodyVars   = result.body_variables           || {};
    lastFormulaLib = result.formula_library_resolved || {};
    lastGlobalVars = result.global_variables         || {};
    _publishHelpContext(result);  // exposes liveResult + body for the AI Help chat
    renderSummary(result);
    _setDisabled('print-btn', false);
    _setDisabled('view-btn', false);
    // v1.49 (rule 2): saved once - stays saved. showBusy() would restore the
    // button to its pre-click state (enabled), so pin it AFTER doneBusy runs.
    // Duplicate is the way to make another costing from this one.
    _markSavedOnce();
    clearOverrideSession();
    // v1.50 — surface the R-series document number this save issued (or carried
    // forward): on the repair panel, and in the toast — the one thing the user
    // reads before the board countdown takes them away.
    const docNo    = result.repair_document_number || null;
    if (docNo) _setRepairDocNumber(docNo);
    const docLabel = docNo ? ` · Document ${docNo}` : '';
    const custName    = result.customer_name ? ` for ${result.customer_name}` : '';
    const verLabel    = ` · ${revLabel(result.version)}`;   // RT10 — REV 0 shown on staff screens too
    const wasEditing  = !!_pendingApproveBase?.edit_record_id;
    if (wasEditing) {
      const verbed = versionAction === 'overwrite' ? 'Overwrote' : 'Saved new revision';
      toast(`${verbed} ${result.quote_number || ('#'+result.record_id)}${custName}${verLabel}${docLabel}`, 'success');
      // v1.42 (Michael 17 Jul) — the edit is committed: drop the edit chrome
      // (banner + "Cancel edit") instead of staying in edit mode. A further
      // save goes through the normal duplicate/version-action flow; reloading
      // stays a clean calculator because the ?edit= query is scrubbed too.
      editingRecordId    = null;
      editingQuoteNumber = null;
      editingVersion     = 1;
      editingChain       = {};   // RT10
      editReplay         = null;
      editBodyVarOverrides = null;
      frozen = null; repricedFrom = null; _frozenReadOnly = false; _frozenReadOnlyMeta = null;   // RT8
      document.getElementById('edit-mode-banner')?.classList.add('hidden');
      try { history.replaceState(null, '', _skinnify(window.location.pathname)); } catch(_) {}
    } else {
      toast(`Costing approved${custName}${verLabel}${docLabel} — saved as #${result.record_id}`, 'success');
    }
    // v1.39.6 — when embedded on the MES shell (/costings/new → LiveCalculator), tell the
    // parent frame a costing was saved so the CostingsDashboard below the calculator refetches
    // without a manual reload (companion to the v1.39.4 KPI-strip fix on the LIST page). No-op
    // when the calculator runs standalone (window.parent === window) or cross-origin.
    if (window.parent && window.parent !== window) {
      try {
        window.parent.postMessage(
          { type: 'mes:costing-saved', recordId: result.record_id, quoteNumber: result.quote_number || null },
          window.location.origin,
        );
      } catch (e) { /* detached / cross-origin parent — non-fatal */ }
    } else if (result.quote_number && !new URLSearchParams(location.search).has('stay')) {
      // v1.49 (Michael, 19 Aug): standalone (not embedded), the calculator takes
      // the user to the costings board itself, with the new row highlighted -
      // after a visible, cancellable countdown, matching the embedded page.
      // ?stay=1 suppresses it entirely (journeys that keep asserting here).
      _savedCountdown(result.quote_number);
    }
  } catch(e) {
    // RT8_RULING_2 — a refusal the server names by code (frozen_mismatch, screen_missing, overwrite_needs_saved_prices,
    // repriced_new_revision_only) carries its plain words: show the sentence alone, never the code, never a raw 409.
    if (e && e.detail && typeof e.detail === 'object' && e.detail.code) { toast(e.detail.message || e.message, 'warn', 9000); return; }
    toast('Approve failed: ' + e.message, 'error');
    btn.disabled = false;
  } finally {
    doneBusy();
    if (justSavedHere) {
      _markSavedOnce();   // hideBusy restored the old label/state; re-pin
      // ...and redraw the repair lines. Whether a line carries its edit/remove
      // controls is decided at RENDER time, and a save redraws the summary but
      // not the lines - so without this they sat there looking live after the
      // save and only refused on click. renderRepairSurface self-guards on
      // repairMode, so this is a no-op for a body costing.
      renderRepairSurface();
    }
  }
}

// v1.49 (rule 2) - the inverse: a screen that is NOT a just-saved costing
// (Duplicate, Edit, body change, REPAIRS mode) gets its save button and its
// lines back. Called at every site that starts a costing the user may still
// change, so the label, the gate and the line lock cannot drift apart.
function _resetSavedOnce() {
  justSavedHere = false;
  _setCaptureForLocked(false);
  const b = document.getElementById('approve-btn');
  if (!b) return;
  b.title = '';
  if (/Saved/.test(b.textContent)) {
    b.innerHTML = '<span id="approve-spin" class="spinner" style="display:none"></span> ✓ Approve &amp; Save Costing';
  }
  // Stays disabled until the next calc enables it - same as a first load.
  b.disabled = true;
}

// v1.49 - standalone post-save countdown to the costings board. A bar under
// the topbar: "Saved A1/08/2026. Going to the costings board in 5s... [Go now] [Stay here]".
// Cancellable because a person may still want Export / View here; the lines are
// already locked, so staying cannot change the record.
function _savedCountdown(quoteNumber) {
  let left = 5;
  const target = '/mes-app/costings?highlight=' + encodeURIComponent(quoteNumber);
  const bar = document.createElement('div');
  bar.id = 'saved-banner';
  bar.setAttribute('data-testid', 'saved-banner');
  bar.style.cssText = 'position:sticky;top:0;z-index:50;display:flex;gap:10px;align-items:center;'
    + 'justify-content:space-between;padding:8px 14px;font-size:13px;'
    + 'background:rgba(16,185,129,.10);border-bottom:1px solid rgba(16,185,129,.4)';
  const txt = document.createElement('span');
  const go = document.createElement('button'); go.className = 'btn btn-primary btn-sm'; go.textContent = 'Go now';
  go.setAttribute('data-testid', 'saved-go-now');
  const stay = document.createElement('button'); stay.className = 'btn btn-outline btn-sm'; stay.textContent = 'Stay here';
  stay.setAttribute('data-testid', 'saved-stay');
  const right = document.createElement('span'); right.style.cssText = 'display:flex;gap:6px';
  right.appendChild(go); right.appendChild(stay);
  bar.appendChild(txt); bar.appendChild(right);
  const host = document.querySelector('.page, main, body') || document.body;
  host.insertBefore(bar, host.firstChild);
  let timer = null;
  const render = function () {
    txt.innerHTML = '<strong>Saved ' + String(quoteNumber).replace(/</g, '&lt;') + '.</strong> Going to the costings board in ' + left + 's…';
  };
  const tick = function () {
    if (left <= 0) { window.location.assign(target); return; }
    render(); left -= 1; timer = setTimeout(tick, 1000);
  };
  go.onclick = function () { if (timer) clearTimeout(timer); window.location.assign(target); };
  stay.onclick = function () { if (timer) clearTimeout(timer); bar.remove(); };
  tick();
}

// v1.49 (Michael's rule 2). After a save the button is disabled and reads
// "Saved" with a title explaining how to make another one. Idempotent.
function _markSavedOnce() {
  _setCaptureForLocked(true);
  const b = document.getElementById('approve-btn');
  if (!b) return;
  b.disabled = true;
  b.title = 'This costing is saved. Use Duplicate to create another from it.';
  if (!/Saved/.test(b.textContent)) b.textContent = 'Saved';
}

// Per-section "show hidden lines" toggle state, keyed by trailer id. Tracks
// v1.59.1 (Michael, 28 Sep) — "NOT SELECTED" section header. A NON-optional
// section with at least one line, where EVERY line was switched off by a
// failed rule condition (excluded_by === 'condition' — never by the user, never
// because an optional section is off), shows NOT SELECTED in place of R0.00.
// Decided by mechanism, not by section name: any section whose rules all
// switch off gets it. Display only — the section total stays a numeric 0 in
// every payload, snapshot and export.
const NOT_SELECTED_TIP = 'Nothing in this section is costed with the options chosen. Click the eye to see the lines.';
const NOT_SELECTED_LABEL_HTML = `<span class="calc-hdr-not-selected" title="${NOT_SELECTED_TIP}" style="float:right;font-family:var(--font-mono);font-size:10px;color:var(--text-dim);font-weight:600;letter-spacing:1px">NOT SELECTED</span>`;
function sectionNotSelected(its) {
  if (!Array.isArray(its) || !its.length) return false;
  return its.every(x => x && !x.section_is_optional && x.excluded && x.excluded_by === 'condition');
}
if (typeof window !== 'undefined') window.sectionNotSelected = sectionNotSelected;

// v1.59.2 (BA ruling 7a) — plain English on a line a RULE switched off. The
// struck-through badge read the engine's condition ("excluded · SRD PU = N")
// under a NOT SELECTED header. It now says why in sales words, built BY
// MECHANISM from the STORED rule (GET /bom's bom_conditions — what the engine
// priced) and the option names the calc was sent with, evaluated exactly as
// calculator.py's _eval_bom_conditions does:
//   include, X = N, X is on   -> "not used with X"
//   include, X = Y, X is off  -> "needs X"
//   exclude, every condition matched -> "not used with X, Y" (a matched "= N" reads "needs X")
//   always_exclude            -> "always left out"
// The engine's words (excluded_reason) stay in the API as they are and ride the
// tooltip for admins. Display only: nothing here reaches a payload, a saved
// costing or a snapshot. User / optional-section exclusions are unchanged.
const RULE_OUT_FALLBACK = 'not used with the options chosen';

// A stored bom_conditions JSON string -> { mode, conditions }, or null (no
// rule, or malformed). The same shapes calculator.py accepts.
function parseStoredRule(raw) {
  if (!raw) return null;
  let p;
  try { p = JSON.parse(raw); } catch (_) { return null; }
  const isCond = c => c && typeof c === 'object' && !Array.isArray(c);
  if (Array.isArray(p)) return { mode: 'include', conditions: p.filter(isCond) };
  if (!isCond(p)) return null;
  const mode = String(p.mode || 'include').toLowerCase();
  if (mode === 'always_exclude') return { mode: 'always_exclude', conditions: [] };
  return { mode: mode === 'exclude' ? 'exclude' : 'include',
           conditions: (Array.isArray(p.all) ? p.all : []).filter(isCond) };
}

// The option names a calc counts as ON — the set _build_bom_items builds from
// the same request: each selected body-option master's material name, plus
// each flag_overrides alias sent as true.
function calcOnOptionNames(payload, bom) {
  const on = new Set();
  const sel = (payload && payload.body_option_selections) || {};
  (bom || []).forEach(r => {
    if (r && r.is_body_option && sel[String(r.id)] && r.material_name) on.add(String(r.material_name));
  });
  const fo = (payload && payload.flag_overrides) || {};
  Object.keys(fo).forEach(n => { if (n && fo[n]) on.add(n); });
  return on;
}

// Why a stored rule switched a line off, in plain English — or null when the
// rule, evaluated here, would NOT switch the line off (a stale rule or flag set:
// the caller falls back rather than guess).
function conditionBadgeText(rule, onNames) {
  if (!rule) return null;
  if (rule.mode === 'always_exclude') return 'always left out';
  const conds = (rule.conditions || []).map(c => {
    const opt = String(c.option || '');
    return { opt, eq: String(c.equals || 'Y').toUpperCase(), on: onNames.has(opt) };
  });
  if (!conds.length) return null;                        // no conditions = always in
  // A condition HOLDS unless it wants Y and the option is off, or N and it is on.
  const holds = c => !((c.eq === 'Y' && !c.on) || (c.eq === 'N' && c.on));
  let why;
  if (rule.mode === 'exclude') {
    if (!conds.every(holds)) return null;                // exclude fires only when all match
    why = conds.filter(c => c.eq === 'Y' || c.eq === 'N');
  } else {
    why = conds.filter(c => !holds(c));
  }
  if (!why.length || why.some(c => !c.opt)) return null;
  const notWith = [...new Set(why.filter(c => c.on).map(c => c.opt))];
  const needs   = [...new Set(why.filter(c => !c.on).map(c => c.opt))];
  const parts = [];
  if (notWith.length) parts.push(`not used with ${notWith.join(', ')}`);
  if (needs.length)   parts.push(`needs ${needs.join(', ')}`);
  return parts.join(' · ');
}

// The badge on an excluded BOM line. A rule-excluded line reads plain English
// with the engine's wording in the tooltip; every other exclusion is unchanged.
function excludedBadgeHtml(it, bRef, onNames) {
  const style = 'display:inline-block;margin-left:6px;font-size:9px;background:rgba(163,113,247,.18);color:#a371f7;border-radius:3px;padding:1px 5px;font-family:var(--font-sans);letter-spacing:.3px;text-decoration:none';
  if (it.excluded_by === 'condition') {
    const text = conditionBadgeText(parseStoredRule(bRef && bRef.bom_conditions), onNames) || RULE_OUT_FALLBACK;
    return ` <span class="bom-rule-out" title="Rule: ${escHtml(it.excluded_reason)}" style="${style}">${escHtml(text)}</span>`;
  }
  return ` <span style="${style}">excluded · ${escHtml(it.excluded_reason)}</span>`;
}

// which sections currently show their soft-excluded (condition-failed) rows.
function _calcHiddenKey(tid) { return `bom_show_hidden_${tid}`; }
function _loadShowHidden(tid) {
  try {
    const raw = localStorage.getItem(_calcHiddenKey(tid));
    return new Set(raw ? JSON.parse(raw) : []);
  } catch(_) { return new Set(); }
}
function _saveShowHidden(tid, set) {
  try { localStorage.setItem(_calcHiddenKey(tid), JSON.stringify([...set])); } catch(_) {}
}
window.toggleShowHidden = function(cat) {
  const tidVal = document.getElementById('trailer-select')?.value;
  if (!tidVal) return;
  const tid = +tidVal;
  const set = _loadShowHidden(tid);
  if (set.has(cat)) set.delete(cat); else set.add(cat);
  _saveShowHidden(tid, set);
  if (typeof lastResult !== 'undefined' && lastResult) {
    renderBOMWithCosts(lastResult.items, bomData);
  }
};

// Local re-render of the BOM table from the cached lastResult so checkbox
// state cascades visually without waiting for the ~700ms scheduleCalc
// debounce + server roundtrip. Totals refresh on the subsequent recalc.
function _rerenderBOMLocal() {
  if (typeof lastResult !== 'undefined' && lastResult && lastResult.items) {
    renderBOMWithCosts(lastResult.items, bomData);
  }
}

// Costings 1: master toggle for an EXTRAS / OPTIONAL EXTRAS section. Flips
// the section into the optional-enabled set, clears any per-row exclusions
// inside it, then re-runs the cost calc so totals reflect the change.
window.toggleOptionalSectionCalc1 = function (cb) {
  const tidVal = document.getElementById('trailer-select')?.value;
  if (!tidVal || !window.OptionalSections) return;
  const tid = +tidVal;
  const sectionId = +cb.dataset.sectionId;
  let ids = [];
  try { ids = JSON.parse(decodeURIComponent(cb.dataset.bomIds || '[]')); } catch (_) { ids = []; }
  window.OptionalSections.toggleSection(tid, 'c1', sectionId, ids, !cb.checked);
  // The master tick leaves EVERY item deselected (v1.47, Michael) — free-hand
  // lines included, or the section would come on with them silently costed.
  _fhSetSectionSelection(sectionId, true);
  // v1.43 — enabling a section that carries a side-doors item offers rear-door removal.
  if (window.OptionalSections.loadEnabled(tid).has(+sectionId)) _maybeOfferRearDoorRemoval(ids);
  _rerenderBOMLocal();
  if (typeof scheduleCalc === 'function') scheduleCalc();
  else if (typeof calculate === 'function') calculate();
};

// Costings 1: per-row tick inside an enabled optional section.
window.toggleOptionalRowCalc1 = function (bomId, excluded, sectionId) {
  const tidVal = document.getElementById('trailer-select')?.value;
  if (!tidVal || !window.OptionalSections) return;
  const tid = +tidVal;
  const hdrTick = sectionId != null
    ? document.querySelector(`.calc-grp-hdr[data-section-id="${sectionId}"] .opt-sec-tick`)
    : null;
  let ids = [];
  try { ids = JSON.parse(decodeURIComponent(hdrTick?.dataset?.bomIds || '[]')); } catch (_) { ids = []; }
  window.OptionalSections.toggleRow(tid, 'c1', sectionId, ids, +bomId, !!excluded);
  if (!excluded) _maybeOfferRearDoorRemoval([+bomId]);   // v1.43 — row just included
  _rerenderBOMLocal();
  if (typeof scheduleCalc === 'function') scheduleCalc();
  else if (typeof calculate === 'function') calculate();
};

// Costings 1: bulk select/deselect every row in an optional section.
window.bulkOptionalRowsCalc1 = function (ev, sectionId, idsAttr, selectAll) {
  if (ev) ev.stopPropagation();
  const tidVal = document.getElementById('trailer-select')?.value;
  if (!tidVal || !window.OptionalSections) return;
  let ids = [];
  try { ids = JSON.parse(decodeURIComponent(idsAttr || '[]')); } catch (_) { ids = []; }
  window.OptionalSections.bulkRows(+tidVal, 'c1', sectionId, ids, !!selectAll);
  // Free-hand lines live in the section too, so a bulk action has to reach them —
  // they carry their own excluded flag rather than a bom_id in the exclusion set.
  _fhSetSectionSelection(sectionId, !selectAll);
  if (selectAll) _maybeOfferRearDoorRemoval(ids);   // v1.43 — bulk include
  _rerenderBOMLocal();
  if (typeof scheduleCalc === 'function') scheduleCalc();
  else if (typeof calculate === 'function') calculate();
};

// Costings 1: click-target version for the X / ✓ section badge (replaces
// the native checkbox UI). Takes an explicit enable flag.
window.setOptionalSectionCalc1 = function (ev, sectionId, idsAttr, enable) {
  if (ev) ev.stopPropagation();
  const tidVal = document.getElementById('trailer-select')?.value;
  if (!tidVal || !window.OptionalSections) return;
  let ids = [];
  try { ids = JSON.parse(decodeURIComponent(idsAttr || '[]')); } catch (_) { ids = []; }
  window.OptionalSections.toggleSection(+tidVal, 'c1', +sectionId, ids, !!enable);
  if (enable) _maybeOfferRearDoorRemoval(ids);   // v1.43 — section enabled via badge
  _rerenderBOMLocal();
  if (typeof scheduleCalc === 'function') scheduleCalc();
  else if (typeof calculate === 'function') calculate();
};

// ── Length-pinned zero-rule detection (3.2 m plywood+glue) ──────────────────
// scripts/rules/apply_32m_plywood_glue_zero.py appends a data-driven guard of
// this exact shape to bill_of_materials formulas. Detection keys off the calc
// RESULT only (formula text + geometry length) — no template or material
// names hardcoded — so any guarded row on any body lights the notice up, and
// it appears/disappears in the same recompute cycle as everything else.
const ZERO_RULE_GUARD_RE = /\*\s*\(0 if abs\(length - ([0-9]*\.?[0-9]+)\) < 1e-9 else 1\)/;
function zeroRuleInfo(result) {
  const out = { active: false, length: null, cats: [], bomIds: new Set() };
  const L = +(result && result.geometry && result.geometry.length);
  if (!isFinite(L)) return out;
  ((result && result.items) || []).forEach(it => {
    const m = ZERO_RULE_GUARD_RE.exec(String(it.formula || ''));
    if (!m || Math.abs(L - parseFloat(m[1])) >= 1e-9) return;
    out.active = true;
    out.length = m[1];
    if (it.bom_id != null) out.bomIds.add(+it.bom_id);
    const cat = it.category || '';
    if (cat && !out.cats.includes(cat)) out.cats.push(cat);
  });
  return out;
}

function renderBOMWithCosts(items, bomRef) {
  const area = document.getElementById('bom-area');
  if (!items.length) return;

  const tidVal = document.getElementById('trailer-select')?.value;
  const tidNum = tidVal ? +tidVal : 0;
  const showHiddenSet = _loadShowHidden(tidNum);
  const _zeroRule = zeroRuleInfo(typeof lastResult !== 'undefined' ? lastResult : null);
  // v1.59.2 — the option names ON in the request these items were computed from.
  const _onNames = calcOnOptionNames(lastResultPayload, bomData);

  const groups = {};
  const firstIdx = {};
  items.forEach((it, i) => {
    const cat = it.category || 'Uncategorised';
    // Look up the BOM row by bom_id (authoritative, per-section) — never by name
    const ref = it.bom_id != null
      ? (bomRef || []).find(b => String(b.id) === String(it.bom_id))
      : null;
    it.__sortOrder = ref && ref.sort_order != null ? ref.sort_order : i;
    if (!groups[cat]) { groups[cat] = []; firstIdx[cat] = it.__sortOrder; }
    else if (it.__sortOrder < firstIdx[cat]) firstIdx[cat] = it.__sortOrder;
    groups[cat].push(it);
  });
  const sortedEntries = sortedGroupEntries(groups, firstIdx, 'material');

  const calcState = JSON.parse(localStorage.getItem(_calcCollapseKey()) || '{}');

  let html = '<table style="width:100%;font-size:12px;border-collapse:collapse">';
  html += `<thead><tr style="background:var(--bg-panel)">
    <th style="padding:6px 8px;text-align:left;color:var(--text-dim);font-size:10px">Material</th>
    <th style="padding:6px 8px;text-align:right;color:var(--text-dim);font-size:10px">Qty</th>
    <th style="padding:6px 8px;text-align:right;color:var(--text-dim);font-size:10px">Unit Price</th>
    <th style="padding:6px 8px;text-align:right;color:var(--text-dim);font-size:10px">Cost</th>
  </tr></thead><tbody>`;

  // Costings 1 optional-section state — read once per render so every
  // section header / row references the same snapshot.
  const _optEnabled = (window.OptionalSections && tidNum)
    ? window.OptionalSections.loadEnabled(tidNum) : new Set();
  const _optRowExcl = (window.OptionalSections && tidNum)
    ? window.OptionalSections.loadRowExcl(tidNum, 'c1') : new Set();
  // v1.43 self-heal — the row-exclusion store is ONLY for per-row unticks inside
  // OPTIONAL sections. A v1.42 edit-reopen briefly swept condition-excluded rows
  // from NORMAL sections in here too (they then rode user_excluded_bom_ids and
  // stuck as "Excluded by user" across radio flips — the N9950-class report,
  // 20 Jul). Drop any stored id whose item's section is not optional; persists
  // so a polluted browser heals itself on the next calc.
  if (_optRowExcl.size && window.OptionalSections && tidNum) {
    const _optByBid = {};
    items.forEach(it => {
      const b = it && (it.bom_id != null ? it.bom_id : it.id);
      if (b != null) _optByBid[+b] = !!it.section_is_optional;
    });
    let _healed = false;
    [..._optRowExcl].forEach(bid => {
      if (_optByBid[bid] === false) { _optRowExcl.delete(bid); _healed = true; }
    });
    if (_healed) window.OptionalSections.saveRowExcl(tidNum, 'c1', _optRowExcl);
  }

  let gIdx = 0;
  for (const [cat, its] of sortedEntries) {
    const gid        = 'cg' + gIdx++;
    // Collapsed by default (user ask): a section is open only if the user has
    // explicitly expanded it (state === false). Unseen sections stay collapsed
    // so the BOM lands as a scannable list of section subtotals.
    const collapsed  = calcState[gid] !== false;
    // Optional section flag carried on every item in the group (server-side).
    const _secOptional = its.some(x => x.section_is_optional);
    const _secId       = _secOptional ? (its.find(x => x.bom_section_id != null) || {}).bom_section_id : null;
    const _secEnabled  = _secOptional && _secId != null && _optEnabled.has(+_secId);
    const _catTotal   = its.reduce((s, it) => {
      const mult = (_singleSideMode && it.section_multiplier > 1) ? it.section_multiplier : 1;
      return s + (it.line_cost || 0) / mult;
    }, 0);
    const catTotal    = _catTotal;
    // v1.59.1 — a section whose rules have switched every line off reads
    // NOT SELECTED instead of R0.00 (display only: catTotal stays a number).
    const _notSelected = sectionNotSelected(its);
    const subtotalTxt = _notSelected ? '' : (hasFullCostAccess ? fmt(catTotal) : '••••');

    // Formula-presence dots: count items in this section linked to each formula type
    const fc = { skin: 0, tape: 0, floor: 0, cleat: 0 };
    its.forEach(it => {
      const ref = it.bom_id != null ? (bomRef || []).find(b => String(b.id) === String(it.bom_id)) : null;
      if (!ref) return;
      if (ref.skin_formula_name)   fc.skin++;
      if (ref.taping_block_name)   fc.tape++;
      if (ref.floor_plate_name)    fc.floor++;
      if (ref.mounting_cleat_name) fc.cleat++;
    });
    const fdot = (color, label, n) => n > 0
      ? `<span title="${n} ${label} ${n===1?'item':'items'} in this section"
          style="display:inline-block;width:8px;height:8px;border-radius:50%;
            background:${color};margin-left:4px;vertical-align:middle"></span>` : '';
    const formulaDots = fdot('#58a6ff', 'skin formula', fc.skin)
                      + fdot('#f0a500', 'taping block', fc.tape)
                      + fdot('#3d9970', 'floor plate', fc.floor)
                      + fdot('#4a90d9', 'mounting cleat', fc.cleat);
    const hasFormulaError = its.some(i => i.formula_error);
    const formulaErrorBadge = hasFormulaError
      ? `<span style="margin-left:8px;font-size:10px;font-weight:700;color:#e53935;letter-spacing:.3px">&#x26A0; Calculation Error on an Item ?</span>`
      : '';

    // Show-hidden eye toggle: per-section, off by default. When ON, soft-
    // excluded rows render struck-through under the section.
    const excludedCount = its.filter(x => x.excluded).length;
    const showHidden = showHiddenSet.has(cat);
    const eyeTitle = excludedCount === 0
      ? 'No hidden items in this section'
      : (showHidden ? `Hide the ${excludedCount} excluded line${excludedCount===1?'':'s'}` : `Show ${excludedCount} excluded line${excludedCount===1?'':'s'}`);
    const eyeBtn = excludedCount > 0
      ? `<span onclick="event.stopPropagation();toggleShowHidden(${JSON.stringify(cat).replace(/"/g,'&quot;')})"
            title="${escHtml(eyeTitle)}"
            style="margin-left:8px;cursor:pointer;font-size:11px;color:${showHidden ? '#a371f7' : 'rgba(230,237,243,.45)'};user-select:none">${showHidden ? '👁' : '👁‍🗨'} ${excludedCount}</span>`
      : '';

    // Optional section header: tick to enable, red text + tooltip. The
    // checkbox stops propagation so the row click still toggles collapse.
    const _optBomIds   = its.map(x => x.bom_id).filter(id => id != null);
    const _optIdsAttr  = encodeURIComponent(JSON.stringify(_optBomIds));
    const _hdrColor    = _secOptional ? 'var(--red,#e35d6a)' : 'var(--blue-hi)';
    const _hdrTitle    = _secOptional
      ? 'Non Standard items — switch the section on, then tick the items you want'
      : 'Click to collapse / expand';
    // Section toggle for optional sections — same native red checkbox
    // as SRD/DRD (calc2-cat-tick style). Checked (red filled X) means
    // EXCLUDED, unchecked (empty box) means included.
    // v1.47 (Michael, 18 Aug) — the master tick shows the SECTION's on/off state,
    // not "are all rows excluded". Those used to be the same thing, because
    // switching a section on also selected every row. Now that switching it on
    // leaves the rows deselected, deriving the tick from the rows would make it
    // spring straight back to checked the moment it was clicked — the section
    // would be on, with the control still showing it off.
    //   checked  = section OFF (nothing in this section can be costed)
    //   indeterminate = section ON with some, but not all, rows selected
    const _optExcludedCount = _optBomIds.filter(id => !_secEnabled || _optRowExcl.has(+id)).length;
    const _optAll = !_secEnabled;
    const _optSome = _secEnabled && _optExcludedCount > 0;
    const _optToggle   = _secOptional
      ? ` <input type="checkbox" class="opt-sec-tick" data-section-id="${_secId}" data-bom-ids="${_optIdsAttr}"
            ${_optAll ? 'checked' : ''}
            ${_optSome ? 'data-indeterminate="1"' : ''}
            onclick="event.stopPropagation()"
            onchange="toggleOptionalSectionCalc1(this)"
            title="${_optAll ? 'Untick to switch this section on — then tick the items you want' : 'Tick to switch this section off'}"
            style="cursor:pointer;width:14px;height:14px;vertical-align:middle;margin-right:6px;accent-color:var(--red)">`
      : '';
    // One pill-style bulk toggle — it flips between "Select all" and
    // "Deselect all" based on whether every row in the section is currently in.
    const _allRowsIncluded = _optBomIds.length > 0 && _secEnabled && _optBomIds.every(id => !_optRowExcl.has(+id));
    const _bulkSelectAll = !_allRowsIncluded;
    const _bulkBtn = _secOptional
      ? ` <button type="button"
            class="calc-bulk-pill-btn"
            onclick="bulkOptionalRowsCalc1(event, ${_secId}, '${_optIdsAttr}', ${_bulkSelectAll}); return false"
            title="${_bulkSelectAll ? 'Tick every item in this section' : 'Untick every item in this section'}"><span class="costing-state-pill calc-bulk-pill state-declined">${_bulkSelectAll ? '✓ Select all' : '✗ Deselect all'}</span></button>`
      : '';
    // v1.47 — "+ Free-hand line" on every OPTIONAL section header (Nadie, 17 Aug):
    // type an extra that isn't in the list. Offered off the is_optional FLAG, not
    // a section name, so it follows the same rule the rest of the section does.
    const _fhBtn = _secOptional ? _fhSectionBtn(_secId, cat) : '';
    html += `<tr class="calc-grp-hdr${collapsed ? ' collapsed' : ''}${_secOptional ? ' opt-sec-hdr' : ''}${_secOptional && !_secEnabled ? ' opt-sec-disabled' : ''}" data-cat-id="${gid}" data-cat-name="${escHtml(cat)}" data-section-id="${_secId != null ? _secId : ''}"
        onclick="toggleCalcGroup('${gid}')"
        title="${escHtml(_hdrTitle)}"
        style="cursor:pointer;user-select:none">
      <td colspan="4" style="padding:6px 8px;background:var(--bg-panel)">
        ${_optToggle}<span class="grp-chevron" style="font-size:10px;margin-right:5px;color:var(--text-dim)">${collapsed ? '▶' : '▼'}</span>
        <span class="calc-hdr-name" style="font-family:var(--font-mono);font-size:10px;color:${_hdrColor};letter-spacing:1px;text-transform:uppercase">${escHtml(cat)}</span><span style="font-family:var(--font-sans);font-size:10px;color:rgba(230,237,243,.55);margin-left:8px;letter-spacing:.2px;text-transform:none">— click on item for detail</span>${_bulkBtn}${_fhBtn}${formulaDots}${formulaErrorBadge}${eyeBtn}
        <span class="calc-hdr-sub" style="float:right;font-family:var(--font-mono);font-size:11px;color:${_hdrColor};font-weight:600;${collapsed ? '' : 'display:none'}">${subtotalTxt}</span>${_notSelected ? NOT_SELECTED_LABEL_HTML : ''}
      </td></tr>`;

    its.forEach(it => {
      // v1.47 — a free-hand line has no bom_id, so none of the id-keyed machinery
      // below (price overrides, recipe badges, the exclusion store) can bind to
      // it. It gets its own row builder and never enters that code path.
      if (it.free_hand) { html += _fhBomRow(it, gid, collapsed, _secEnabled); return; }
      // Soft-excluded rows: only render if the section's eye toggle is ON.
      // When rendered, the row is struck-through and dimmed; qty/price/cost
      // columns are muted so it's visually obvious nothing was counted.
      // Exception — items in optional sections always render so the user can
      // see and tick them. They're greyed when section disabled / unticked.
      if (it.excluded && !showHidden && !it.section_is_optional) return;
      // bom_id is authoritative — unique per section, set by the server.
      // Only match by id; do NOT fall back to name match (ambiguous across sections).
      const bid         = it.bom_id != null ? String(it.bom_id) : '';
      const bRef        = bid ? bomData.find(b => String(b.id) === bid) : null;
      const mid         = bRef ? String(bRef.material_id) : '';
      const ov          = bid ? priceOverrides[bid] : null;
      const isOv        = !!ov;
      const outdatedLabel = !isOv ? outdatedUpdateLabel(bRef?.last_updated) : null;
      const recentLabel = !isOv ? recentUpdateLabel(bRef?.last_updated) : null;
      // Bulk-updated within last 30 days → amber tint + tooltip
      const bulkAt = bRef?.last_bulk_update_at;
      const isBulk = !isOv && bulkAt && (Date.now() - new Date(bulkAt).getTime()) < 30*864e5;
      const bulkTip = isBulk ? `Items price updated by group: ${bRef.last_bulk_update_note || ''}` : null;
      const priceCls    = isOv ? 'price-override-cell' : (isBulk ? 'price-bulk-cell' : (outdatedLabel ? 'price-outdated-cell' : (recentLabel ? 'price-recent-cell' : '')));
      const ovTooltip   = isOv && ov.reason ? `Reason: ${ov.reason}` : (isOv ? 'Quote-only price override' : null);
      const tooltipText = ovTooltip || bulkTip || outdatedLabel || recentLabel;
      const tooltipAttr = _priceTipAttrs(tooltipText);
      // RT13 — a quantity set for this quote (mock-up 05): the server's line carries it, so a saved quote opened for
      // Edit shows it straight from its stored lines. The typed number in red with *, the calculated one struck below.
      const isQtyOv     = it.qty_override != null;
      const qtyCell     = isQtyOv
        ? `class="price-override-cell"${_priceTipAttrs('Quantity set for this quote. Reason: ' + (it.qty_override_reason || ''))}`
        : '';
      const qtyHtml     = isQtyOv
        ? `${fmtNum(it.quantity,3)} ${it.unit}<span class="override-badge">*</span><div data-testid="qty-calculated" style="font-size:10px;color:var(--text-dim);text-decoration:line-through">${fmtNum(it.qty_calculated,3)} ${it.unit}</div>`
        : (it.formula_error ? '— err —' : fmtNum(it.quantity,3) + ' ' + it.unit);
      const priceCell   = priceCls ? `class="${priceCls}"${tooltipAttr}` : (tooltipAttr ? tooltipAttr : '');
      const badge       = isOv ? '<span class="override-badge">*</span>' : '';
      const updatedBadge = importUpdatedBadge(bRef?.price_updated_at);
      const skinName    = bRef?.skin_formula_name;
      const skinRegion  = bRef?.skin_formula_region || 'standard';
      const skinItems   = bRef?.skin_formula_items || null;
      const skinBadge   = skinName ? `<span style="display:inline-block;margin-left:4px;font-size:9px;background:var(--blue);color:#fff;border-radius:3px;padding:1px 5px;vertical-align:middle;font-family:var(--font-sans);letter-spacing:.3px">◎ SKIN</span>` : '';
      const tapingName  = bRef?.taping_block_name;
      const tapingBadge = tapingName ? `<span title="Price from taping block: ${escHtml(tapingName)}" style="display:inline-block;margin-left:4px;font-size:9px;background:#1a1200;color:#f0a500;border:1px solid #b07800;border-radius:3px;padding:1px 5px;vertical-align:middle;font-family:var(--font-sans);letter-spacing:.3px">⊡ TAPING</span>` : '';
      const floorName   = bRef?.floor_plate_name;
      const floorBadge  = floorName ? `<span title="Price from floor plate: ${escHtml(floorName)}" style="display:inline-block;margin-left:4px;font-size:9px;background:#0a1f15;color:#3d9970;border:1px solid #2d7a57;border-radius:3px;padding:1px 5px;vertical-align:middle;font-family:var(--font-sans);letter-spacing:.3px">⊞ FLOOR</span>` : '';
      const cleatName   = bRef?.mounting_cleat_name;
      const cleatBadge  = cleatName ? `<span title="Price from mounting cleat: ${escHtml(cleatName)}" style="display:inline-block;margin-left:4px;font-size:9px;background:#0a1825;color:#4a90d9;border:1px solid #2a6db5;border-radius:3px;padding:1px 5px;vertical-align:middle;font-family:var(--font-sans);letter-spacing:.3px">⊟ CLEAT</span>` : '';
      const adjLineCost = (_singleSideMode && it.section_multiplier > 1) ? it.line_cost / it.section_multiplier : it.line_cost;
      const unitPrice   = hasFullCostAccess ? (fmt(it.unit_price) + badge + skinBadge + tapingBadge + floorBadge + cleatBadge) : '••••';
      const lineCost    = hasFullCostAccess ? fmt(adjLineCost) : '••••';
      const bomRowId    = bid;  // authoritative from server, already per-section
      const bomFormula  = bRef ? (bRef.formula || it.formula || '') : (it.formula || '');
      const skinSubtitle = skinName
        ? `<div style="font-size:10px;color:var(--blue);font-family:var(--font-mono);margin-top:1px">◎ ${escHtml(skinName)} · ${skinRegion.toUpperCase()}</div>`
        : '';
      const tapingSubtitle = tapingName
        ? `<div style="font-size:10px;color:#f0a500;font-family:var(--font-mono);margin-top:1px">⊡ ${escHtml(tapingName)}</div>`
        : '';
      const floorSubtitle = floorName
        ? `<div style="font-size:10px;color:#3d9970;font-family:var(--font-mono);margin-top:1px">⊞ ${escHtml(floorName)}</div>`
        : '';
      const cleatSubtitle = cleatName
        ? `<div style="font-size:10px;color:#4a90d9;font-family:var(--font-mono);margin-top:1px">⊟ ${escHtml(cleatName)}</div>`
        : '';
      const skinData   = (skinName && skinItems) ? ` data-skin-name="${escHtml(skinName)}" data-skin-region="${escHtml(skinRegion)}" data-skin-items='${JSON.stringify(skinItems).replace(/'/g,"&#39;")}'` : '';
      const tapingData = tapingName ? ` data-taping-id="${bRef.taping_block_id}"` : '';
      const floorData  = floorName  ? ` data-floor-id="${bRef.floor_plate_id}"` : '';
      const cleatData  = cleatName  ? ` data-cleat-id="${bRef.mounting_cleat_id}"` : '';
      // Excluded rows render struck-through + dimmed, with a tooltip showing
      // which condition kept them out.
      const excludedStyle = it.excluded
        ? 'text-decoration:line-through;opacity:.5;'
        : '';
      const excludedRowTooltip = it.excluded && it.excluded_reason
        ? ` title="Excluded — condition: ${escHtml(it.excluded_reason)}"`
        : (it.condition_summary
            ? ` title="Conditional row — rule: ${escHtml(it.condition_summary)}"`
            : '');
      // Condition chip: always shown when the row has any rule. Excluded form
      // reads "excluded · …" (purple, struck-through); included form reads
      // "when …" (same purple) so the user sees which lines are conditional
      // even before toggling a flag.
      const excludedBadge = it.excluded && it.excluded_reason
        ? excludedBadgeHtml(it, bRef, _onNames)
        : (it.condition_summary
            ? ` <span style="display:inline-block;margin-left:6px;font-size:9px;background:rgba(163,113,247,.18);color:#a371f7;border-radius:3px;padding:1px 5px;font-family:var(--font-sans);letter-spacing:.3px;text-decoration:none">when ${escHtml(it.condition_summary)}</span>`
            : '');
      // Optional-section per-row checkbox: rendered for every item in an
      // optional section so the row reflects ✓ included / ✗ excluded state
      // visually whether the section is enabled or not. When the section
      // is disabled, every item shows unchecked (X) and the checkbox is
      // disabled — the user must tick the section header first.
      const _rowOptional = !!it.section_is_optional;
      const _rowEnabled  = _rowOptional && _secEnabled;
      const _rowExcluded = _rowOptional && it.bom_id != null && _optRowExcl.has(+it.bom_id);
      const _rowIncluded = _rowOptional && _rowEnabled && !_rowExcluded;
      // Per-item tick — native red checkbox matching the SRD-style.
      // Checked (red filled X) = EXCLUDED, unchecked (empty box) = included.
      const _rowTick = _rowOptional
        ? `<input type="checkbox" class="opt-row-tick" data-bom-id="${bomRowId}"
              ${_rowIncluded ? '' : 'checked'}
              onclick="event.stopPropagation()"
              onchange="toggleOptionalRowCalc1(${bomRowId}, this.checked, ${_secId})"
              title="${_rowIncluded ? 'Tick to exclude this item' : 'Untick to include this item'}"
              style="cursor:pointer;width:13px;height:13px;vertical-align:middle;margin-right:6px;accent-color:var(--red,#e35d6a)">`
        : '';
      const _optStyle = _rowOptional && (!_rowIncluded) ? 'text-decoration:line-through;opacity:.5;' : '';
      // Length-pinned zero rule: this row's guard fired — its R0,00 line
      // total renders bold red (Default 7b) while the rule is active.
      const _ruleZeroed = _zeroRule.active && it.bom_id != null && _zeroRule.bomIds.has(+it.bom_id);
      const _ruleZeroTip = _ruleZeroed ? ` title="${escHtml(_zeroRule.length)} m rule: costed at R0,00"` : '';
      html += `<tr class="calc-grp-row${skinName ? ' bom-skin-row' : ''}${tapingName ? ' bom-taping-row' : ''}${floorName ? ' bom-floor-row' : ''}${cleatName ? ' bom-cleat-row' : ''}${it.excluded ? ' bom-excluded-row' : ''}${_rowOptional ? ' opt-sec-row' : ''}${_ruleZeroed ? ' zero-rule-row' : ''}" data-cat-group="${gid}"
          data-material-id="${mid}"
          data-bom-id="${bomRowId}"
          data-formula="${escHtml(bomFormula)}"
          data-qty="${it.quantity}"
          data-unit="${escHtml(it.unit || '')}"
          data-material-name="${escHtml(it.material)}"
          data-unit-price="${bRef ? bRef.price : it.unit_price}"${skinData}${tapingData}${floorData}${cleatData}${excludedRowTooltip}
          style="border-bottom:1px solid rgba(48,54,61,.4);${collapsed ? 'display:none;' : ''}${excludedStyle}${_optStyle}">
        <td style="padding:5px 8px">
          <div style="font-size:12px">${_rowTick}${escHtml(it.material)}${updatedBadge}${excludedBadge}</div>
          <div style="font-size:10px;color:var(--text-dim);font-family:var(--font-mono)">${it.formula}</div>
          ${it.formula_error ? `<div style="font-size:10px;font-weight:700;color:#e53935;margin-top:2px" title="${it.formula_unknown_vars && it.formula_unknown_vars.length ? 'Unknown token(s): {' + it.formula_unknown_vars.join('}, {') + '}' : 'Formula could not be evaluated'}">&#x26A0; Calculation Error ?${it.formula_unknown_vars && it.formula_unknown_vars.length ? ' — unknown: {' + escHtml(it.formula_unknown_vars.join('}, {')) + '}' : ''}</div>` : ''}
          ${skinSubtitle}${tapingSubtitle}${floorSubtitle}${cleatSubtitle}
        </td>
        <td ${qtyCell} data-testid="calc-qty" style="padding:5px 8px;text-align:right;font-family:var(--font-mono);color:${isQtyOv ? 'var(--red)' : (it.formula_error ? '#e53935' : 'var(--text-dim)')};white-space:nowrap">${qtyHtml}</td>
        <td ${priceCell} style="padding:5px 8px;text-align:right;font-family:var(--font-mono);white-space:nowrap">${unitPrice}</td>
        <td class="calc-line-cost"${_ruleZeroTip} style="padding:5px 8px;text-align:right;font-family:var(--font-mono);color:${_ruleZeroed ? '#e53935' : ((isOv || isQtyOv) ? 'var(--red)' : 'var(--text-head)')};font-weight:${_ruleZeroed ? 700 : 600};white-space:nowrap">${it.excluded ? '<span style="color:var(--text-dim)">—</span>' : lineCost}</td>
      </tr>`;
    });
  }
  // ── Chassis breakdown (if enabled) ──────────────────────
  const _ch = (typeof lastResult !== 'undefined' && lastResult) ? lastResult.chassis : null;
  if (_ch && _ch.items && _ch.items.length) {
    const SELECTED_KINDS = new Set(['Suspension', 'Brake kit', 'Lifting axle', 'Tyre', 'Rim']);
    const selected  = _ch.items.filter(it => SELECTED_KINDS.has(it.kind));
    const constants = _ch.items.filter(it => !SELECTED_KINDS.has(it.kind));

    // Distinct chassis palette — amber/orange so it's clearly separate from the blue body sections
    const CH_ACCENT = '#FFB454';   // bright amber for headers
    const CH_DIVIDER_BG = 'linear-gradient(90deg,#3a2410 0%,#5a3415 50%,#3a2410 100%)';
    const CH_HDR_BG = '#2a1d0d';   // dark amber-tinged panel for sub-headers

    const renderChassisGroup = (title, rows, opts = {}) => {
      if (!rows.length) return '';
      const gid       = 'cg' + gIdx++;
      const collapsed = !!calcState[gid];
      const subtotal  = rows.reduce((s, r) => s + (r.line_cost || 0), 0);
      const subTxt    = hasFullCostAccess ? fmt(subtotal) : '••••';
      const accent    = opts.accent || CH_ACCENT;
      const bg        = opts.bg || CH_HDR_BG;
      const fontSize  = opts.fontSize || '10px';
      const indent    = opts.indent ? 'padding-left:22px;' : '';
      let h = `<tr class="calc-grp-hdr${collapsed ? ' collapsed' : ''}" data-cat-id="${gid}" data-cat-name="${escHtml(title)}"
          onclick="toggleCalcGroup('${gid}')"
          title="Click to collapse / expand"
          style="cursor:pointer;user-select:none">
        <td colspan="4" style="padding:6px 8px;background:${bg};${indent}">
          <span class="grp-chevron" style="font-size:10px;margin-right:5px;color:${accent}">${collapsed ? '▶' : '▼'}</span>
          <span style="font-family:var(--font-mono);font-size:${fontSize};color:${accent};letter-spacing:1px;text-transform:uppercase;font-weight:700">${escHtml(title)}</span>
          <span class="calc-hdr-sub" style="float:right;font-family:var(--font-mono);font-size:11px;color:${accent};font-weight:700;${collapsed ? '' : 'display:none'}">${subTxt}</span>
        </td></tr>`;
      rows.forEach(it => {
        const unitPrice = hasFullCostAccess ? fmt(it.unit_price) : '••••';
        const lineCost  = hasFullCostAccess ? fmt(it.line_cost)  : '••••';
        h += `<tr class="calc-grp-row" data-cat-group="${gid}"
            style="border-bottom:1px solid rgba(48,54,61,.4);${collapsed ? 'display:none' : ''}">
          <td style="padding:5px 8px">
            <div style="font-size:12px">${escHtml(it.label)}</div>
            <div style="font-size:10px;color:var(--text-dim);font-family:var(--font-mono)">${escHtml(it.kind)}</div>
          </td>
          <td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);color:var(--text-dim)">${fmtNum(it.qty,2)} ea</td>
          <td style="padding:5px 8px;text-align:right;font-family:var(--font-mono)">${unitPrice}</td>
          <td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);color:var(--text-head);font-weight:600">${lineCost}</td>
        </tr>`;
      });
      return h;
    };

    // Divider banner that visually separates chassis from body BOM
    const chTotal = hasFullCostAccess ? fmt(_ch.subtotal) : '••••';
    html += `<tr><td colspan="4" style="padding:0">
      <div style="background:${CH_DIVIDER_BG};
                  padding:10px 12px;margin-top:6px;display:flex;justify-content:space-between;align-items:center">
        <span style="font-family:var(--font-mono);font-size:13px;letter-spacing:2px;color:${CH_ACCENT};text-transform:uppercase">
          ▼▼  CHASSIS  ▼▼
        </span>
        <span style="font-family:var(--font-mono);font-size:13px;color:${CH_ACCENT}">${chTotal}</span>
      </div>
    </td></tr>`;

    // Selected components (suspension / brakes / tyres / rims / lifting axles)
    html += renderChassisGroup(
      `Selected — Axles · Brakes · Tyres`,
      selected,
      { accent: '#FFB454', bg: '#2a1d0d' }
    );

    // Constants — sub-divided by kind (running_gear, steel, etc.) with a different accent
    if (constants.length) {
      const byKind = {};
      constants.forEach(it => {
        const k = it.kind || 'other';
        (byKind[k] = byKind[k] || []).push(it);
      });
      // Constants section banner (lighter amber so the sub-groups under it stand apart)
      html += `<tr><td colspan="4" style="padding:6px 12px;background:#1f1608">
        <span style="font-family:var(--font-mono);font-size:11px;letter-spacing:1.5px;color:#FFD27A;text-transform:uppercase">
          Chassis Constants
        </span>
      </td></tr>`;
      // Stable, predictable order
      const ORDER = ['running_gear', 'steel', 'aluminium', 'electrical', 'paint', 'other'];
      const kinds = Object.keys(byKind).sort((a, b) => {
        const ai = ORDER.indexOf(a); const bi = ORDER.indexOf(b);
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      });
      // Sub-groups share the Chassis Constants accent
      kinds.forEach(k => {
        const pretty = k.replace(/_/g, ' ');
        html += renderChassisGroup(
          `${pretty}`,
          byKind[k],
          { accent: '#FFD27A', bg: '#161b22', fontSize: '10px', indent: true }
        );
      });
    }
  }

  html += '</tbody></table>';
  area.innerHTML = html;
  area.querySelectorAll('.opt-sec-tick[data-indeterminate="1"]').forEach(cb => { cb.indeterminate = true; });
  const _chassisCount = (_ch && _ch.items) ? _ch.items.length : 0;
  document.getElementById('bom-count').textContent = `${items.length}${_chassisCount ? ' + ' + _chassisCount + ' chassis' : ''} items`;
  const lbl = document.getElementById('bom-collapse-lbl');
  if (lbl) lbl.style.display = 'flex';
  _showTipsToggle();
  _calcSyncCheckbox();
  _updateNoDoorsWarning();   // v1.43 — re-evaluate after every calc (side-doors inclusion may have changed)
}

function renderSummary(result) {
  const area = document.getElementById('summary-area');
  const grand = document.getElementById('grand-total');

  // ── Admin single-side mode: scale down categories that have a ×N multiplier ──
  const _isAdmin = typeof isAdmin !== 'undefined' && isAdmin;
  const mults = result.category_multipliers || {};
  let displayTotals = result.category_totals;
  let grandAdjust = 1; // ratio to apply to grand_total / matsTotal when in single-side mode
  if (_singleSideMode && _isAdmin) {
    displayTotals = {};
    let origSum = 0, adjSum = 0;
    for (const [cat, total] of Object.entries(result.category_totals)) {
      const m = mults[cat] || 1;
      displayTotals[cat] = total / m;
      origSum += total;
      adjSum  += total / m;
    }
    grandAdjust = origSum > 0 ? adjSum / origSum : 1;
  }

  // ── Category breakdown (detail rows) ──────────────────
  // Build a set of optional section names from items so the summary row
  // for any is_optional section (e.g. OPTIONAL EXTRAS) renders in red.
  const _optionalCats = new Set();
  (result.items || []).forEach(it => {
    if (it.section_is_optional) _optionalCats.add(it.bom_section || it.category || '');
  });
  let html = '<div class="summary-box">';
  if (_singleSideMode && _isAdmin) {
    html += `<div style="text-align:center;font-size:10px;color:#FFB454;font-weight:700;
        letter-spacing:.05em;padding:3px 0 5px;border-bottom:1px dashed var(--border);margin-bottom:4px">
      ½ ONE SIDE VIEW — click elsewhere to reset
    </div>`;
  }
  // Length-pinned zero-rule banner (ratified copy — Default 7a). Re-derived on
  // every recompute, so it appears/disappears live with length + body changes.
  const _zeroRuleSummary = zeroRuleInfo(result);
  if (_zeroRuleSummary.active) {
    html += `<div class="zero-rule-banner" style="color:#e53935;font-weight:700;font-size:11px;line-height:1.45;
        border:1px solid #e53935;border-radius:6px;background:rgba(229,57,53,.08);
        padding:6px 9px;margin-bottom:7px">${escHtml(_zeroRuleSummary.length)} m rule active:
      4MM PF PLYWOOD + GLUE LINE are costed at R0,00 on
      ${_zeroRuleSummary.cats.map(escHtml).join(' and ')} for this body.</div>`;
  }
  if (hasFullCostAccess) {
    for (const [cat, total] of Object.entries(displayTotals)) {
      const mult = mults[cat];
      let badge = '';
      if (mult && mult !== 1) {
        if (_singleSideMode && _isAdmin) {
          badge = ` <span title="Showing 1 side (click to restore × ${mult})"
              onclick="_singleSideMode=false;renderSummary(lastResult);renderBOMWithCosts(lastResult.items,bomData)"
              style="margin-left:5px;background:#1a2a1a;color:#4caf50;border:1px solid #4caf50;
              border-radius:4px;padding:0 5px;font-size:9px;font-weight:700;cursor:pointer">× 1</span>`;
        } else {
          const clickAttr = _isAdmin
            ? `onclick="_singleSideMode=true;renderSummary(lastResult);renderBOMWithCosts(lastResult.items,bomData)" style="margin-left:5px;background:#3a1a1a;color:#ff6b6b;border:1px solid #f44336;border-radius:4px;padding:0 5px;font-size:9px;font-weight:700;cursor:pointer" title="Click to view one-side cost"`
            : `style="margin-left:5px;background:#3a1a1a;color:#ff6b6b;border:1px solid #f44336;border-radius:4px;padding:0 5px;font-size:9px;font-weight:700" title="× ${mult} multiplier"`;
          badge = ` <span ${clickAttr}>× ${mult}</span>`;
        }
      }
      const _rowColor = _optionalCats.has(cat) ? 'var(--red,#e35d6a)' : 'var(--text-dim)';
      html += `<div class="summary-row">
        <span class="s-label" style="font-size:11px;color:${_rowColor}">${cat}${badge}</span>
        <span class="s-val" style="font-size:11px;color:${_rowColor}">${fmt(total)}</span>
      </div>`;
    }
  }

  // ── Materials Cost subtotal ────────────────────────────
  const matsRaw = result.materials_total != null ? result.materials_total : result.grand_total;
  const matsTotal = matsRaw * grandAdjust;
  html += `<div class="summary-row" style="border-top:2px solid var(--border);margin-top:4px;padding-top:6px">
    <span class="s-label" style="font-weight:600">Materials Cost</span>
    <span class="s-val" style="font-weight:600">${fmt(matsTotal)}</span>
  </div>`;

  // ── Chassis subtotal (if enabled) ──────────────────────
  const adjGrand = result.grand_total * grandAdjust;
  if (result.chassis && hasFullCostAccess) {
    const ch = result.chassis;
    html += `<div class="summary-row">
      <span class="s-label" style="font-size:11px;color:#FFB454">Chassis (${ch.axle_count}-axle · ${ch.tyre_count} tyres)</span>
      <span class="s-val" style="font-size:11px;color:#FFB454">${fmt(ch.subtotal)}</span>
    </div>`;
    html += `<div class="summary-row" style="border-top:1px dashed var(--border);margin-top:4px;padding-top:6px">
      <span class="s-label" style="font-weight:600">Body + Chassis</span>
      <span class="s-val" style="font-weight:600">${fmt(adjGrand)}</span>
    </div>`;
  }

  // Cost per m² (small detail). v1.47 — a REPAIRS costing has no body and so no
  // floor area: a cost per m² would be a meaningless number, so the row is
  // dropped rather than printed as zero.
  if (!result.is_repair) {
    html += `<div class="summary-row" style="margin-bottom:8px">
      <span class="s-label" style="font-size:10px;color:var(--text-dim)">Cost / m²</span>
      <span class="s-val" style="font-size:10px;color:var(--text-dim)">${fmt(result.cost_per_sqm * grandAdjust)}</span>
    </div>`;
  }

  // ── Additions ─────────────────────────────────────────
  // withMargin = pre-ratio total (manufacturing + margin). DO NOT use
  // result.selling_price here — after /api/approve, selling_price already
  // includes the ratio division, so re-dividing here would double-apply it.
  const marginAmount = (result.profit_amount || 0) * grandAdjust;
  const withMargin = (result.grand_total + (result.profit_amount || 0)) * grandAdjust;

  let totalCost = adjGrand;

  // Margin
  if (marginAmount > 0) {
    totalCost += marginAmount;
    html += `<div class="summary-row highlight-green">
      <span class="s-label">Margin (${result.profit_margin}%)</span>
      <span class="s-val">+ ${fmt(marginAmount)}</span>
    </div>`;
  }

  // Ratio — applied to (materials + margin), not materials alone
  const ratioVal = parseFloat(document.getElementById('f-ratio').value);
  if (!isNaN(ratioVal) && ratioVal > 0) {
    const ratioLabel = document.getElementById('f-ratio').selectedOptions[0]?.text || '';
    const ratioAddition = withMargin / ratioVal - withMargin;
    totalCost = withMargin + ratioAddition;
    html += `<div class="summary-row highlight-green">
      <span class="s-label">Ratio (${ratioLabel})</span>
      <span class="s-val">+ ${fmt(ratioAddition)}</span>
    </div>`;
  }

  // ── Total Cost ─────────────────────────────────────────
  html += `<div class="summary-row total" style="margin-top:4px">
    <span>TOTAL COST</span>
    <span class="s-val">${fmt(totalCost)}</span>
  </div>`;

  // ── Discount → Net Total rows (always rendered; hidden when no discount).
  //    They carry stable IDs so the discount handlers update them IN PLACE —
  //    typing in the inputs must never re-render the <input> (that resets the
  //    caret to the start and reverses the digits). ──
  html += `<div class="summary-row highlight-green" id="disc-row" style="display:none">
    <span class="s-label" id="disc-label">Discount</span>
    <span class="s-val" id="disc-val">− ${fmt(0)}</span>
  </div>
  <div class="summary-row total" id="net-row" style="color:var(--blue-hi);display:none">
    <span>NET TOTAL</span>
    <span class="s-val" id="net-val">${fmt(0)}</span>
  </div>`;
  html += '</div>';

  if (hasFullCostAccess) {
    // ── Discount entry (% OR amount — entering one zeroes the other) ─────────
    const _pctVal = (discountKind === 'percent' && discountInput) ? (+discountInput) : '';
    const _amtVal = (discountKind === 'amount'  && discountInput) ? (+discountInput) : '';
    html += `<div style="margin-top:14px;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg-panel)">
      <div style="font-size:10px;letter-spacing:1px;text-transform:uppercase;color:var(--text-dim);margin-bottom:6px">Discount</div>
      <div style="display:flex;gap:8px">
        <div style="flex:1">
          <label for="disc-pct" style="font-size:10px;color:var(--text-dim)">Percent %</label>
          <input id="disc-pct" type="number" min="0" max="100" step="0.1" class="form-control" placeholder="0"
                 value="${_pctVal}" oninput="applyDiscountInput('percent', this)"
                 style="font-size:12px;padding:4px 6px;width:100%">
        </div>
        <div style="flex:1">
          <label for="disc-amt" style="font-size:10px;color:var(--text-dim)">Amount R</label>
          <input id="disc-amt" type="number" min="0" step="0.01" class="form-control" placeholder="0"
                 value="${_amtVal}" oninput="applyDiscountInput('amount', this)"
                 style="font-size:12px;padding:4px 6px;width:100%">
        </div>
      </div>
    </div>`;

    // v1.47 (Nadie 17 Aug) — the two geometry tiles ("Floor / Surface Area" and
    // "Wall / Roof Area") are removed from COST SUMMARY: ICB never used the figures.
    // Display only — result.geometry still arrives from the server and still feeds the
    // formulas; nothing else on this panel read these two tiles.
  }

  area.innerHTML = html;

  // Remember the gross total + default sub-line so the discount handlers can
  // refresh the display without a full re-render.
  lastGrossTotal = totalCost;
  // v1.46 (Michael) — the sub-line under Total Cost is EMPTY by default. It used
  // to carry "Selling Price: …" (and a "… / m²" fallback), which cost a line in
  // a panel that was already squashing the category totals; both figures are on
  // the Cost Summary above. The sub-line now speaks only for a DISCOUNTED total
  // ("Was X · less Y discount") — see refreshDiscountDisplay — because nothing
  // else on the panel explains that.
  _defaultSubText = '';

  refreshDiscountDisplay();   // sets grand-total + sub + disc/net rows from the globals
}

// ── Discount state (entered in the Cost Summary, applied to the Total Cost) ───
let discountKind   = null;   // 'percent' | 'amount' | null
let discountInput  = 0;      // raw value the user typed
let lastGrossTotal = 0;      // last rendered gross Total Cost (for in-place refresh)
let _defaultSubText = '';    // non-discount sub-line text

// Compute the discount + net for a given gross total, honouring the clamps the
// server also applies (percent 0–100, amount ≤ total). Pure — reads the globals.
function computeDiscount(base) {
  base = +base || 0;
  let amount = 0;
  if (discountKind === 'percent' && discountInput > 0) {
    amount = base * Math.min(Math.max(discountInput, 0), 100) / 100;
  } else if (discountKind === 'amount' && discountInput > 0) {
    amount = Math.min(discountInput, base);
  }
  amount = Math.round(amount * 100) / 100;
  return { amount, net: Math.round((base - amount) * 100) / 100 };
}

// Update the Discount / Net Total rows, the headline and the sub-line IN PLACE
// (no innerHTML re-render), so the discount inputs keep their caret while typing.
function refreshDiscountDisplay() {
  const d = computeDiscount(lastGrossTotal);
  const show = d.amount > 0;
  const discRow = document.getElementById('disc-row');
  const netRow  = document.getElementById('net-row');
  const grand   = document.getElementById('grand-total');
  const sub     = document.getElementById('grand-total-sub');
  if (discRow) {
    discRow.style.display = show ? '' : 'none';
    const lbl = document.getElementById('disc-label');
    if (lbl) lbl.textContent = discountKind === 'percent' ? `Discount (${+discountInput}%)` : 'Discount';
    const dv = document.getElementById('disc-val');
    if (dv) dv.textContent = `− ${fmt(d.amount)}`;
  }
  if (netRow) {
    netRow.style.display = show ? '' : 'none';
    const nv = document.getElementById('net-val');
    if (nv) nv.textContent = fmt(d.net);
  }
  if (grand) grand.textContent = fmt(show ? d.net : lastGrossTotal);
  if (sub) sub.textContent = show ? `Was ${fmt(lastGrossTotal)} · less ${fmt(d.amount)} discount` : _defaultSubText;
}

// Typing in either discount box: entering a value in one zeroes the other. Only
// the OTHER input is touched (cleared) — never the one being typed in — and the
// figures refresh in place, so the caret and digit order are preserved.
function applyDiscountInput(kind, el) {
  const v = parseFloat(el.value);
  if (isNaN(v) || v <= 0) {
    if (discountKind === kind) { discountKind = null; discountInput = 0; }
  } else {
    discountKind = kind;
    discountInput = v;
    const other = document.getElementById(kind === 'percent' ? 'disc-amt' : 'disc-pct');
    if (other) other.value = '';
  }
  refreshDiscountDisplay();
  try { saveLastSession(); } catch (_) {}
}

function viewFullResults() {
  if (!lastRecordId) {
    toast('Approve and save the costing first', 'warn');
    return;
  }
  // v1.47 — route audit (Nadie 17 Aug): this was the one calculator→results hop that
  // bypassed _skinnify, so "View Full Results" from /mes/calculator opened the results
  // page WITHOUT the MES skin. Standalone /calculator is unaffected (_skinnify no-ops).
  window.open(_skinnify(`/results/${lastRecordId}`), '_blank');
}

function printResults() {
  if (!lastRecordId) {
    toast('Approve and save the costing first', 'warn');
    return;
  }
  window.print();
}

function escHtml(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Enable/disable a control that may not exist on every page sharing this file
// (v1.46 removed Print / Full Report from Calculator 1; Calculator 2 kept them).
function _setDisabled(id, disabled) {
  const el = document.getElementById(id);
  if (!el) return;
  // v1.49 (Michael's rule 2): once a costing is SAVED it may not be saved again
  // from this screen. Every recalc used to re-enable the button through here and
  // let the user save the same repair for the same client and items again and
  // again. The gate is justSavedHere - NOT lastRecordId, which is also set when
  // a costing is opened for EDIT and would leave that screen unsaveable.
  if (id === 'approve-btn' && !disabled && justSavedHere) return;
  el.disabled = disabled;
}


// ══ v1.45 — VALIDATED REFERENCES ═══════════════════════════════════════════
// Nadie marks a costing that balanced with her Excel as a validated reference;
// she recalls one as a starting point from the paired dropdown under Body Type;
// and after every recompute, a costing whose configuration EXACTLY matches an
// active reference gets a quiet green tick (within tolerance) or a red drift
// warning (beyond it).
//
// Deliberately unrelated to the admin "BOM Snapshots" feature — no shared
// names, routes or wording. Everything here is additive: nothing in the
// approve/save path, the edit pins, or verifyEditBalance is touched.
//
// ⚠ CLASS TRAP (banked): native confirm/prompt/alert die SILENTLY inside the
// calculator embed iframe. Every dialog below goes through app.js's
// promptModal / confirmModal / alertModal.

let _vrefCaps       = null;   // { tolerance_pct, can_manage, can_tune } — fetched once
let _vrefsForTrailer = [];    // active references for the body type on screen
let _vrefMatchSeq   = 0;      // guards the banner against out-of-order match replies

async function _vrefLoadCaps() {
  if (_vrefCaps) return _vrefCaps;
  try {
    _vrefCaps = await api('GET', '/api/validated-references/settings');
  } catch (_) {
    // Non-fatal: an older/permission-less environment simply gets no feature.
    _vrefCaps = { tolerance_pct: 2, can_manage: false, can_tune: false };
  }
  const markBtn = document.getElementById('vref-mark-btn');
  if (markBtn) markBtn.style.display = _vrefCaps.can_manage ? '' : 'none';
  return _vrefCaps;
}

function _vrefDims(ref) {
  const d = (ref && ref.dims) || {};
  const parts = [d.length, d.width, d.height].filter(v => v != null);
  return parts.length === 3 ? parts.join(' × ') + ' m' : '';
}

function _vrefDate(iso) {
  if (!iso) return '';
  const dt = new Date(iso);
  return isNaN(dt) ? '' : dt.toLocaleDateString(undefined,
    { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Fill the paired dropdown for the selected body type. Hidden entirely when
 *  that body type has no active references — Nadie only sees it where it means
 *  something. */
async function refreshValidatedReferences() {
  const wrap = document.getElementById('vref-picker-wrap');
  const sel  = document.getElementById('vref-select');
  if (!wrap || !sel) return;
  const tid = document.getElementById('trailer-select')?.value;
  if (!tid) { wrap.style.display = 'none'; _vrefsForTrailer = []; return; }
  try {
    _vrefsForTrailer = await api('GET', `/api/validated-references?trailer_type_id=${+tid}`);
  } catch (_) {
    _vrefsForTrailer = [];
  }
  if (!_vrefsForTrailer.length) { wrap.style.display = 'none'; return; }
  // The reference list for this body type has just landed — re-evaluate the
  // costing on screen against it. Without this, a verdict computed before the
  // list existed (or one lost to a superseded recompute) would sit stale until
  // the next recalculation. Guarded on the payload belonging to THIS body type
  // so a mid-switch stale payload can never paint.
  if (lastResult && lastCalcPayload &&
      +lastCalcPayload.trailer_type_id === +tid) {
    checkValidatedReferenceDrift();
  }
  const label = document.getElementById('vref-picker-label');
  if (label) label.textContent = `Validated references (${_vrefsForTrailer.length})`;
  sel.innerHTML = '<option value="">— Start from a validated reference —</option>' +
    _vrefsForTrailer.map(r => {
      const bits = [r.label, _vrefDims(r), _vrefDate(r.created_at)].filter(Boolean);
      return `<option value="${r.id}">${escHtml(bits.join(' · '))}</option>`;
    }).join('');
  sel.value = '';
  wrap.style.display = '';
}

/** Recall: load a reference's full configuration as a COPY.
 *
 *  Mirrors editCalculation's faithful hydration (pre-seed the per-trailer
 *  stores → loadBOM({preserveInputs}) → hard-restore the configurator drafts →
 *  pin the saved body variables) but DELIBERATELY never sets editingRecordId /
 *  editingQuoteNumber / the edit banner, so the reference's own record can
 *  never be edited or overwritten — a reference is read-only by definition.
 *
 *  The steps are duplicated rather than factored out of editCalculation on
 *  purpose: that block is N9936 / v1.39.10 edit-pin territory and is on this
 *  work order's do-not-touch list. The journey asserts the recalled totals
 *  reproduce the reference exactly, which is what keeps the two honest. */
async function recallValidatedReference(refId) {
  const sel = document.getElementById('vref-select');
  if (!refId) return;
  const ref = _vrefsForTrailer.find(r => String(r.id) === String(refId));
  if (sel) sel.value = '';
  if (!ref) return;

  const doneLoading = showLoadingOverlay(`Loading validated reference “${ref.label}”…`);
  try {
    const payload = await api('GET', `/api/calculations/${ref.calculation_id}`);
    if (!payload.trailer_type_id) throw new Error('Reference costing has no body type');
    const snap  = payload.ui_snapshot || {};
    const saved = payload.saved_result || null;
    const tid   = +payload.trailer_type_id;

    clearOverrideSession();   // a recalled reference starts from clean prices
    document.getElementById('trailer-select').value = payload.trailer_type_id;

    // 1) Pre-seed the per-trailer stores BEFORE loadBOM so preserveInputs keeps
    //    the reference's selections instead of the body type's current defaults.
    try {
      const bos = snap.body_option_selections || payload.body_option_selections;
      if (bos) localStorage.setItem(`body_opt_sel_${tid}`, JSON.stringify(bos));
      if (snap.drd_srd) localStorage.setItem(`drd_srd_${tid}`, JSON.stringify(snap.drd_srd));
    } catch (_) {}
    if (window.OptionalSections) {
      window.OptionalSections.saveEnabled(tid,
        new Set((snap.optional_sections_enabled || payload.optional_sections_enabled || [])
          .map(Number).filter(Number.isFinite)));
      window.OptionalSections.saveRowExcl(tid, 'c1',
        new Set((snap.optional_row_excl || payload.user_excluded_bom_ids || [])
          .map(Number).filter(Number.isFinite)));
    }
    bodyOptionSelections = { ...(snap.body_option_selections || payload.body_option_selections || {}) };
    drdSrdEnabled        = { ...(snap.drd_srd || {}) };
    _resetQuoteVars(tid);   // RT2 — the reference's thicknesses ride its edit pins below

    await loadBOM({ preserveInputs: true });
    applyCalculationInputs(payload);          // dims, margin, customer, body options

    // 2) Hard-restore the configurator draft stores AFTER loadBOM's one-time
    //    seed, and pin the trailer so runCalc's payload build uses these exact
    //    values — they drive excluded_categories + flag_overrides server-side.
    _draftFlagStateTrailer = tid;
    if (snap.draft_flag_state)       draftFlagState          = { ...snap.draft_flag_state };
    if (snap.draft_flag_vars)        draftFlagVars           = { ...snap.draft_flag_vars };   // v1.53 name-only thicknesses
    else if (payload.flag_overrides) Object.assign(draftFlagState, payload.flag_overrides);
    if (snap.draft_category_radio)   draftCategoryRadioState = { ...snap.draft_category_radio };
    if (snap.draft_masterless_cat)   draftMasterlessCatState = { ...snap.draft_masterless_cat };
    if (snap.draft_folder)           draftFolderState        = { ...snap.draft_folder };
    if (snap.body_option_selections) bodyOptionSelections    = { ...snap.body_option_selections };
    if (snap.drd_srd)                drdSrdEnabled           = { ...snap.drd_srd };
    // v1.39.10 pin: reproduce the reference's EPS/PU thicknesses regardless of
    // later global copy-on-switches.
    editBodyVarOverrides = (saved && saved.body_variables && Object.keys(saved.body_variables).length)
      ? { ...saved.body_variables } : null;

    // 3) Price overrides ride along so the recalled load balances with the
    //    reference; the user is free to clear them.
    if (snap.price_overrides && Object.keys(snap.price_overrides).length) {
      priceOverrides = JSON.parse(JSON.stringify(snap.price_overrides));
    } else {
      rebuildOverridesFromSaved(payload.overrides, payload.override_reasons);
    }
    // RT13 — the reference's quantities ride along too, so the recalled load balances
    _restoreQtyOverrides(snap.qty_overrides, payload.qty_overrides, payload.qty_override_reasons);
    saveOverridesToSession();

    restoreEditRatio(payload.ratio_value, snap.ratio);
    await restoreChassisSelection(snap.chassis || payload.chassis);
    restoreOptionalSectionsFromResult(tid, saved && saved.items);

    try { renderBodyOptions(bomData); } catch (_) {}
    refreshBomDisplay();

    // COPY semantics: no binding to the reference's record. Saving from here
    // creates a brand-new costing through the normal flow.
    editingRecordId    = null;
    editingVersion     = 1;
    editingQuoteNumber = null;
    editingChain       = {};   // RT10
    editReplay         = null;
    lastRecordId       = null;
    // ...which makes this a fresh-start site like Duplicate and Edit, so it owes
    // the same reset. It was the one that never called it: before v1.49 that only
    // left a stale "Saved" label behind, but the save-once gate would now be stuck
    // on for a recall done straight after a save.
    _resetSavedOnce();

    await runCalc();

    const note = document.getElementById('vref-recalled-note');
    if (note) note.textContent = `Loaded from reference “${ref.label}”`;
    await refreshValidatedReferences();
    toast(`Loaded from validated reference “${ref.label}”`, 'info');
  } catch (e) {
    toast('Failed to load the validated reference: ' + e.message, 'error');
  } finally {
    doneLoading();
  }
}

/** Mark the costing on screen as a validated reference.
 *
 *  A reference must point at a SAVED record — no shadow copies. An unsaved
 *  costing is offered the normal save flow instead of being silently copied.
 *
 *  v1.46.1 — the reference must also point at the costing the user is LOOKING
 *  AT. The binding is verified against the selected body type before writing:
 *  marking a stale id attached the reference to a different body, so its
 *  dropdown never appeared where the user expected it. */
/** Name the ACTUAL reason the Save-first flow fired.
 *
 *  All three exits used to share one sentence — "a validated reference has to
 *  point at a saved costing" — which is true but not the reason in two of them,
 *  and reads as a bug when the costing plainly HAS been saved. Michael hit the
 *  dims case (saved at 5.3, typed 5.6, then marked): from the outside the app
 *  simply refused, with nothing on screen explaining why.
 *
 *  #confirm-message is set with textContent and styled `white-space: pre-line`,
 *  so a second line renders — but no markup, and nothing user-supplied is
 *  interpolated (dimensions are numbers off the record and the inputs).
 */
function _vrefSaveFirstMessage(blockedBy, savedDims) {
  const trio = d => ['length', 'width', 'height']
    .map(k => (d && d[k] != null && d[k] !== '') ? d[k] : '—').join(' × ');
  if (blockedBy === 'dims') {
    return `This costing was saved at ${trio(savedDims)} m, but the boxes now read `
         + `${trio(getDims())} m.\n`
         + 'Dimensions are part of a reference’s identity, so save it at the size '
         + 'on screen first, then mark it?';
  }
  if (blockedBy === 'body') {
    return 'The costing last saved in this session is for a different body type.\n'
         + 'Save the one on screen now, then mark it?';
  }
  return 'A validated reference has to point at a saved costing.\n'
       + 'Save this costing now, then mark it?';
}

async function markAsValidatedReference() {
  const caps = await _vrefLoadCaps();
  if (!caps.can_manage) return;
  if (!lastResult) { toast('Cost the body first, then mark it', 'warn'); return; }

  const selectedTid = +document.getElementById('trailer-select')?.value || null;
  const recordId = editingRecordId || lastRecordId;

  // Confirm, AGAINST THE SERVER, that the bound costing really is the body type
  // on screen. Both bindings go stale the same way — a saved id survives a
  // body-type switch, and so does an edit binding — and client-side bookkeeping
  // has to be maintained at every site that sets or clears either id. One
  // authoritative read on a deliberate user action covers every path (save,
  // ?edit=, a restored session) and cannot drift.
  let saved = null;
  let blockedBy = null;                    // WHY the Save-first flow fired
  let savedDims = null;                    // the bound record's dims, for the message
  if (recordId) {
    try {
      saved = await api('GET', `/api/calculations/${recordId}`);
    } catch (_) {
      saved = null;                        // unreadable → treat as unsaved
    }
    if (saved && selectedTid && +saved.trailer_type_id !== selectedTid) {
      saved = null;                        // bound to a DIFFERENT body type
      blockedBy = 'body';
    }
    // v1.46.3 — dims are part of a reference's IDENTITY (they feed the
    // fingerprint), so a length/width/height typed after the save means the
    // screen shows a different configuration than the bound record. Marking
    // then would label one costing while pointing at another — Michael hit
    // exactly this: saved at 5.3, typed 5.6, marked, and the row read
    // "5.6x2.5x2.4" against a 5.3 record. Same remedy as a body-type switch:
    // fall into the Save-first flow. Margin/ratio/overrides deliberately do
    // NOT trigger this — they are not identity.
    if (saved) {
      const live = getDims();
      const rec = saved.dimensions || {};
      const moved = ['length', 'width', 'height'].some(k =>
        Math.abs((+live[k] || 0) - (+rec[k] || 0)) > 0.0005);
      if (moved) {
        savedDims = rec;
        saved = null;                      // screen dims ≠ the bound record's
        blockedBy = 'dims';
      }
    }
  }
  if (!saved) {
    const go = await confirmModal(_vrefSaveFirstMessage(blockedBy, savedDims),
                                  { okText: 'Approve & Save Costing', title: 'Save first' });
    if (go) approveCosting();
    return;
  }

  // Describe the costing the reference POINTS AT, not whatever is currently
  // typed into the boxes — those can have moved on since the save.
  const tName = document.getElementById('trailer-select')?.selectedOptions?.[0]?.text || '';
  const d = saved.dimensions || getDims();
  const suggested = [tName, [d.length, d.width, d.height].filter(v => v != null).join('x')]
    .filter(Boolean).join(' ');
  const label = await promptModal('Name this validated reference:', suggested,
                                  { title: 'Mark as validated reference' });
  if (label === null) return;
  if (!String(label).trim()) { toast('A name is required', 'warn'); return; }

  const btn = document.getElementById('vref-mark-btn');
  const spin = document.getElementById('vref-mark-spin');
  if (btn) btn.disabled = true;
  if (spin) spin.style.display = '';
  try {
    const ref = await api('POST', '/api/validated-references',
                          { calculation_id: +recordId, label: String(label).trim() });
    toast(`Marked as validated reference “${ref.label}”`, 'success');
    await refreshValidatedReferences();
    await checkValidatedReferenceDrift();
  } catch (e) {
    toast('Could not mark this costing: ' + e.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
    if (spin) spin.style.display = 'none';
  }
}

/** After every recompute: match the live configuration against the active
 *  references and render the verdict. Exact match + within tolerance → a quiet
 *  green tick; exact match + beyond tolerance → the red drift warning with the
 *  categories that moved; no match → nothing at all.
 *
 *  This is a display hint only. It never writes, never blocks, and any failure
 *  simply clears the banner. */
async function checkValidatedReferenceDrift() {
  const banner = document.getElementById('vref-banner');
  if (!banner) return;
  if (!lastResult || !lastCalcPayload) { banner.innerHTML = ''; return; }
  // Rapid recomputes (typing in a dimension, re-selecting a body type) leave
  // several match calls in flight at once, and their responses can land out of
  // order — a stale "no match" arriving last would silently blank a live
  // warning. Only the newest call is allowed to paint.
  const seq = ++_vrefMatchSeq;
  try {
    const verdict = await api('POST', '/api/validated-references/match', {
      trailer_type_id:           lastCalcPayload.trailer_type_id,
      dimensions:                lastCalcPayload.dimensions,
      body_option_selections:    lastCalcPayload.body_option_selections || {},
      excluded_categories:       lastCalcPayload.excluded_categories || [],
      flag_overrides:            lastCalcPayload.flag_overrides || {},
      user_excluded_bom_ids:     lastCalcPayload.user_excluded_bom_ids || [],
      optional_sections_enabled: lastCalcPayload.optional_sections_enabled || [],
      body_variables:            lastResult.body_variables || {},
      grand_total:               lastResult.grand_total,
      category_totals:           lastResult.category_totals || {},
    });
    if (seq !== _vrefMatchSeq) return;            // superseded — leave the DOM alone
    if (!verdict.matched) { banner.innerHTML = ''; return; }
    const ref = verdict.reference;
    const c   = verdict.comparison;
    if (c.within_tolerance) {
      banner.innerHTML =
        `<span data-testid="vref-tick" style="color:#4ade80">✓ Matches validated reference ` +
        `“${escHtml(ref.label)}”${ref.created_at ? ' (' + escHtml(_vrefDate(ref.created_at)) + ')' : ''}` +
        `</span>`;
      return;
    }
    const sign  = c.delta >= 0 ? '+' : '−';
    const moved = (c.category_deltas || []).map(d => {
      const s = d.delta >= 0 ? '+' : '−';
      return `${escHtml(d.category)} ${s}${fmt(Math.abs(d.delta))}`;
    }).join(', ');
    banner.innerHTML =
      `<span data-testid="vref-warning" style="color:#ffb340">⚠ This configuration was validated as ` +
      `“${escHtml(ref.label)}”${ref.created_at ? ' on ' + escHtml(_vrefDate(ref.created_at)) : ''} ` +
      `at ${fmt(c.reference_total)}. Current cost ${fmt(c.live_total)} ` +
      `(${sign}${Math.abs(c.delta_pct).toFixed(1)}%, tolerance ${c.tolerance_pct}%).` +
      (moved ? `<br>Categories moved: ${moved}.` : '') +
      `</span>`;
  } catch (_) {
    if (seq === _vrefMatchSeq) banner.innerHTML = '';
  }
}

// ── Manage list (§8 smallest surface: list + soft retire, + admin tolerance) ──

async function openValidatedRefsManager() {
  openModal('modal-validated-refs');
  await _vrefRenderManager();
}

async function _vrefRenderManager() {
  const caps = await _vrefLoadCaps();
  const list = document.getElementById('vref-manage-list');
  const tid  = document.getElementById('trailer-select')?.value;
  if (list) list.innerHTML = '<div style="color:var(--text-dim)">Loading…</div>';

  const tolWrap = document.getElementById('vref-tolerance-wrap');
  if (tolWrap) tolWrap.style.display = caps.can_tune ? '' : 'none';
  const tolInput = document.getElementById('vref-tolerance');
  if (tolInput) tolInput.value = caps.tolerance_pct;

  let rows = [];
  try {
    rows = await api('GET', `/api/validated-references?trailer_type_id=${+tid}&include_retired=true`);
  } catch (e) {
    if (list) list.innerHTML = `<div style="color:var(--red)">${escHtml(e.message)}</div>`;
    return;
  }
  if (!list) return;
  if (!rows.length) {
    list.innerHTML = '<div style="color:var(--text-dim)">This body type has no validated references yet.</div>';
    return;
  }
  list.innerHTML = rows.map(r => {
    const meta = [_vrefDims(r), _vrefDate(r.created_at), r.created_by, r.quote_number]
      .filter(Boolean).map(escHtml).join(' · ');
    const retire = (caps.can_manage && r.active)
      ? `<button class="btn btn-outline btn-sm" data-testid="vref-retire-${r.id}"
                 onclick="retireValidatedReference(${r.id})">Retire</button>`
      : (r.active ? '' : '<span style="font-size:11px;color:var(--text-dim)">Retired</span>');
    return `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;
                 padding:8px 0;border-bottom:1px solid var(--border);
                 ${r.active ? '' : 'opacity:.55'}">
              <div>
                <div style="font-weight:600">★ ${escHtml(r.label)}</div>
                <div style="font-size:11px;color:var(--text-dim)">${meta}</div>
              </div>
              <div>${retire}</div>
            </div>`;
  }).join('');
}

async function retireValidatedReference(refId) {
  const ok = await confirmModal(
    'Retire this validated reference? It stops matching and leaves the dropdown — ' +
    'the costing itself is untouched, and the reference is kept for the record.',
    { okText: 'Retire', title: 'Retire validated reference' });
  if (!ok) return;
  try {
    await api('POST', `/api/validated-references/${refId}/retire`);
    toast('Validated reference retired', 'info');
    await _vrefRenderManager();
    await refreshValidatedReferences();
    await checkValidatedReferenceDrift();
  } catch (e) {
    toast('Could not retire it: ' + e.message, 'error');
  }
}

async function saveValidatedRefTolerance() {
  const input = document.getElementById('vref-tolerance');
  const note  = document.getElementById('vref-tolerance-note');
  const pct   = parseFloat(input?.value);
  if (isNaN(pct) || pct < 0) { if (note) note.textContent = 'Enter a number ≥ 0'; return; }
  try {
    const saved = await api('PUT', '/api/validated-references/settings', { tolerance_pct: pct });
    if (_vrefCaps) _vrefCaps.tolerance_pct = saved.tolerance_pct;
    if (note) note.textContent = 'Saved';
    await checkValidatedReferenceDrift();
  } catch (e) {
    if (note) note.textContent = e.message;
  }
}

// ── Chassis add-on ─────────────────────────────────────────────────────────
let _chassisOptions = null;  // { suspension:[], brake:[], tyre:[], rim:[], lifting_axle:[] }
let _chassisLoaded  = false;

async function _loadChassisOptions() {
  if (_chassisLoaded) return _chassisOptions;
  try {
    const r = await api('GET', '/api/chassis/options');
    _chassisOptions = r.by_kind || r;  // tolerate either shape
    _chassisLoaded = true;
  } catch (e) {
    toast('Failed to load chassis options: ' + e.message, 'error');
    _chassisOptions = { suspension:[], brake:[], tyre:[], rim:[], lifting_axle:[] };
  }
  return _chassisOptions;
}

function _fillSelect(sel, items, { placeholder } = {}) {
  if (!sel) return;
  const prev = sel.value;
  let html = placeholder ? `<option value="">${placeholder}</option>` : '';
  html += items.map(o => {
    const price = (o.price || 0).toFixed(2);
    return `<option value="${o.id}">${escHtml(o.label)} — R ${price}</option>`;
  }).join('');
  sel.innerHTML = html;
  if (prev && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
}

function switchCfgTab(tab) {
  const isBody    = tab === 'body';
  document.getElementById('cfg-pane-body').style.display    = isBody ? '' : 'none';
  document.getElementById('cfg-pane-chassis').style.display = isBody ? 'none' : '';

  const tBody    = document.getElementById('cfg-tab-body');
  const tChassis = document.getElementById('cfg-tab-chassis');

  tBody.style.borderBottomColor = isBody ? 'var(--blue)' : 'transparent';
  tBody.style.color             = isBody ? 'var(--blue)' : 'var(--text-dim)';
  tBody.style.fontWeight        = isBody ? '600' : 'normal';

  tChassis.style.borderBottomColor = !isBody ? 'var(--blue)' : 'transparent';
  tChassis.style.color             = !isBody ? 'var(--blue)' : 'var(--text-dim)';
  tChassis.style.fontWeight        = !isBody ? '600' : 'normal';

  try { localStorage.setItem('cfg_tab', tab); } catch(_) {}
}

async function onChassisToggle() {
  if (frozen || _frozenReadOnly) {   // RT8 — the chassis is as saved
    document.getElementById('f-chassis-on').checked = !document.getElementById('f-chassis-on').checked;
    toast(FROZEN_LOCK_TEXT, 'warn');
    return;
  }
  const on = document.getElementById('f-chassis-on').checked;
  const wrap = document.getElementById('chassis-fields');
  wrap.style.display = on ? '' : 'none';
  if (!on) return;

  // Default chassis length to body length on first enable
  const chLen = document.getElementById('f-ch-length');
  const bodyLen = document.getElementById('f-length').value;
  if (chLen && bodyLen && !chLen.dataset.userTouched) {
    chLen.value = bodyLen;
  }

  await _loadChassisOptions();
  _refreshChassisDropdowns();
}

function _refreshChassisDropdowns() {
  if (!_chassisOptions) return;
  const axles = +document.getElementById('f-ch-axles').value || 3;
  const style = document.getElementById('f-ch-tyre-style').value || 'dual';

  const suspensions = (_chassisOptions.suspension || []).filter(o =>
    o.is_active && (o.axle_count == null || o.axle_count === axles));
  _fillSelect(document.getElementById('f-ch-suspension'), suspensions, { placeholder: '— Select suspension —' });

  const brakes = (_chassisOptions.brake || []).filter(o =>
    o.is_active && (o.axle_count == null || o.axle_count === axles));
  _fillSelect(document.getElementById('f-ch-brake'), brakes, { placeholder: '— Select brake kit —' });

  const tyres = (_chassisOptions.tyre || []).filter(o =>
    o.is_active && (!o.tyre_style || o.tyre_style === style));
  _fillSelect(document.getElementById('f-ch-tyre'), tyres, { placeholder: '— Select tyre —' });

  const rims = (_chassisOptions.rim || []).filter(o =>
    o.is_active && (!o.tyre_style || o.tyre_style === style));
  _fillSelect(document.getElementById('f-ch-rim'), rims, { placeholder: '— Select rim —' });

  const liftSel  = document.getElementById('f-ch-lift-type');
  const liftCnt  = document.getElementById('f-ch-lift-count');
  const liftHint = document.getElementById('ch-lift-hint');
  if (axles === 3) {
    const lifts = (_chassisOptions.lifting_axle || []).filter(o => o.is_active);
    _fillSelect(liftSel, lifts, { placeholder: '— None —' });
    liftSel.disabled = false;
    liftCnt.disabled = false;
    if (liftHint) liftHint.style.display = 'none';
  } else {
    liftSel.innerHTML = '<option value="">— 3-axle only —</option>';
    liftSel.disabled = true;
    liftCnt.value = '0';
    liftCnt.disabled = true;
    if (liftHint) liftHint.style.display = '';
  }

  _updateChassisCounts();
}

function _updateChassisCounts() {
  const axles = +document.getElementById('f-ch-axles').value || 0;
  const lift  = +document.getElementById('f-ch-lift-count').value || 0;
  const style = document.getElementById('f-ch-tyre-style').value;
  const perAxle = style === 'super_single' ? 2 : 4;
  const total = (axles + lift) * perAxle;
  document.getElementById('ch-tyre-count').textContent = total;
  document.getElementById('ch-rim-count').textContent  = total;
}

function onChassisAxleChange() { _refreshChassisDropdowns(); scheduleCalc(); }
function onChassisTyreStyleChange() { _refreshChassisDropdowns(); scheduleCalc(); }

function getChassisSelection() {
  const on = document.getElementById('f-chassis-on')?.checked;
  if (!on) return { enabled: false };
  const v = id => document.getElementById(id)?.value || '';
  return {
    enabled: true,
    length: +v('f-ch-length') || 0,
    axle_count: +v('f-ch-axles') || 0,
    lift_count: +v('f-ch-lift-count') || 0,
    tyre_style: v('f-ch-tyre-style') || 'dual',
    suspension_id: +v('f-ch-suspension') || null,
    lift_type_id:  +v('f-ch-lift-type')  || null,
    brake_id:      +v('f-ch-brake')      || null,
    tyre_id:       +v('f-ch-tyre')       || null,
    rim_id:        +v('f-ch-rim')        || null,
  };
}

// ── Formula hover tooltip ─────────────────────────────────────────────────────

// Geometry variable names sorted longest-first so longer names match before shorter ones
// (e.g. "floor_thickness" before a hypothetical "floor").
const _GEO_KEYS = [
  'insulation_thickness','floor_thickness','panel_thickness',
  'total_panel_area','front_rear_area','surface_area',
  'wall_area','roof_area','floor_area',
  'num_axles','num_doors','volume',
  'length','width','height',
];

function _resolveFormulaForTooltip(formula) {
  if (!formula || /^\s*\d+(\.\d+)?\s*$/.test(formula) || formula.trim() === '1') return null;
  const geo = (lastResult && lastResult.geometry) ? lastResult.geometry : {};
  let s = formula;

  // 1. Replace {VAR} tokens
  s = s.replace(/\{([^}]+)\}/g, (match, name) => {
    const key = name.trim();
    const keyUp = key.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(lastBodyVars, keyUp)) {
      return lastBodyVars[keyUp].toFixed(3);
    }
    const keyLo = key.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(lastFormulaLib, keyLo)) {
      return lastFormulaLib[keyLo].toFixed(4);
    }
    const gv = Object.entries(lastGlobalVars).find(([k]) => k.toUpperCase() === keyUp);
    if (gv) return parseFloat(gv[1].toFixed(6)).toString();
    return '?';
  });

  // 2. Replace geometry variable names with their numeric values
  _GEO_KEYS.forEach(k => {
    if (!Object.prototype.hasOwnProperty.call(geo, k)) return;
    const val = geo[k];
    // Use word-boundary regex so "floor_area" doesn't eat "floor" inside another token
    s = s.replace(new RegExp('\\b' + k + '\\b', 'g'), parseFloat(val.toFixed(3)));
  });

  return s;
}

function _rawFormulaHtml(formula) {
  // Render raw formula with {VAR} tokens styled in amber
  return escHtml(formula).replace(/\{([^}]+)\}/g,
    (m, n) => `<span style="color:#b45309">{${escHtml(n)}}</span>`);
}

function _buildFormulaTooltipHtml(formula, qty, unit) {
  const resolved = _resolveFormulaForTooltip(formula);

  // Collect unique {VAR} tokens and their resolved values for the legend
  const tokens = [...new Set((formula.match(/\{([^}]+)\}/g) || []))];
  const geo = (lastResult && lastResult.geometry) ? lastResult.geometry : {};

  const legendRows = tokens.map(tok => {
    const key = tok.slice(1, -1).trim();
    const keyUp = key.toUpperCase();
    const keyLo = key.toLowerCase();
    let val, type;
    if (Object.prototype.hasOwnProperty.call(lastBodyVars, keyUp)) {
      val = lastBodyVars[keyUp].toFixed(3);
      type = 'body';
    } else if (Object.prototype.hasOwnProperty.call(lastFormulaLib, keyLo)) {
      val = lastFormulaLib[keyLo].toFixed(4);
      type = 'lib';
    } else {
      const gv = Object.entries(lastGlobalVars).find(([k]) => k.toUpperCase() === keyUp);
      if (gv) { val = parseFloat(gv[1].toFixed(6)).toString(); type = 'global'; }
      else     { val = '?'; type = 'unknown'; }
    }
    const color = type === 'body' ? '#b45309' : type === 'lib' ? '#7c3aed' : type === 'global' ? '#a16207' : '#dc2626';
    const label = type === 'global' ? ' <span style="font-size:9px;opacity:.6">(global)</span>' : '';
    return `<span style="display:inline-block;margin:2px 10px 2px 0;white-space:nowrap">
      <span style="color:${color};font-family:var(--font-mono)">${escHtml(tok)}</span>
      <span style="color:var(--text-dim)"> = </span>
      <span style="color:var(--text)">${escHtml(val)}</span>${label}
    </span>`;
  }).join('');

  // Also show any geometry vars used, if the formula references them
  const geoUsed = _GEO_KEYS.filter(k => {
    return Object.prototype.hasOwnProperty.call(geo, k) &&
           new RegExp('\\b' + k + '\\b').test(formula);
  });
  const geoRows = geoUsed.map(k => {
    const val = parseFloat(geo[k].toFixed(3));
    return `<span style="display:inline-block;margin:2px 10px 2px 0;white-space:nowrap">
      <span style="color:#2563eb;font-family:var(--font-mono)">${escHtml(k)}</span>
      <span style="color:var(--text-dim)"> = </span>
      <span style="color:var(--text)">${val}</span>
    </span>`;
  }).join('');

  const unitLabel = unit && unit !== 'each' ? ` ${escHtml(unit)}` : '';

  let html = `<div style="font-size:10px;letter-spacing:.8px;text-transform:uppercase;color:var(--text-dim);margin-bottom:6px">Formula</div>`;
  html += `<div style="font-family:var(--font-mono);font-size:11px;color:var(--text-dim);word-break:break-all;line-height:1.6">${_rawFormulaHtml(formula)}</div>`;

  if (resolved) {
    html += `<div style="margin:5px 0;color:var(--text-dim);font-size:10px">↓ substituted</div>`;
    html += `<div style="font-family:var(--font-mono);font-size:12px;color:#15803d;word-break:break-all;line-height:1.6">${escHtml(resolved)}</div>`;
  }

  html += `<div style="margin-top:7px;font-family:var(--font-mono);font-size:12px">
    <span style="color:var(--text-dim)">Qty: </span>
    <strong style="color:var(--text-head)">${fmtNum(qty, 4)}${unitLabel}</strong>
  </div>`;

  if (legendRows || geoRows) {
    html += `<div style="margin-top:8px;padding-top:7px;border-top:1px solid var(--border);font-size:11px;line-height:1.8">${legendRows}${geoRows}</div>`;
  }

  return html;
}

function _showFormulaTooltip(e, row) {
  const formula = row.getAttribute('data-formula') || '';
  const qty     = parseFloat(row.getAttribute('data-qty') || '0');
  const unit    = row.getAttribute('data-unit') || '';
  if (!formula || formula === '1') return;

  const tt = document.getElementById('formula-tooltip');
  if (!tt) return;
  tt.innerHTML = _buildFormulaTooltipHtml(formula, qty, unit);
  tt.style.display = 'block';
  _positionFormulaTooltip(e, tt);
}

function _hideFormulaTooltip() {
  const tt = document.getElementById('formula-tooltip');
  if (tt) tt.style.display = 'none';
}

function _positionFormulaTooltip(e, tt) {
  const vw = window.innerWidth, vh = window.innerHeight;
  const tw = Math.min(460, vw * 0.9);
  let x = e.clientX + 18, y = e.clientY + 14;
  if (x + tw > vw - 8) x = vw - tw - 8;
  const th = tt.offsetHeight || 200;
  if (y + th > vh - 8) y = Math.max(8, vh - th - 8);
  tt.style.left = x + 'px';
  tt.style.top  = y + 'px';
  tt.style.maxWidth = tw + 'px';
}

// Global BOM tooltip state — clicking any row is a page-level toggle
// 'on'         — all tooltips active; pricing rows show breakdown
// 'on-formula' — all tooltips active; pricing rows show formula qty instead
// 'off'        — no tooltips anywhere
// Plain row click:   on → off → on
// Pricing row click: on → on-formula → off → on
const _PRICING_ROW_CLASSES    = ['bom-skin-row','bom-taping-row','bom-floor-row','bom-cleat-row'];
// v1.51 (Michael, 25 Aug): starts 'off'. This state used to default to 'on'
// and could only be changed by CLICKING a BOM row - an undiscoverable control -
// so the formula panel fired on every hover with no obvious way to stop it. The
// "Tips" checkbox in the BOM header is now the visible owner of this state; the
// click cycle still works, but only while Tips is on.
let   _globalTooltipState     = 'off';
let   _suppressPricingTooltip = false;  // set before document handlers fire (bubble order)

function _isPricingRow(row) {
  return _PRICING_ROW_CLASSES.some(c => row.classList.contains(c));
}
function _hidePricingTooltips() {
  const s = document.getElementById('skin-tip');
  if (s) s.classList.remove('visible');
  ['taping-tip','floor-tip','cleat-tip'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
}

function _initFormulaTooltip() {
  const area = document.getElementById('bom-area');
  if (!area) return;

  area.addEventListener('mouseover', e => {
    const row = e.target.closest('tr.calc-grp-row');
    if (!row) { _hideFormulaTooltip(); _suppressPricingTooltip = false; return; }

    if (_globalTooltipState === 'off') {
      _suppressPricingTooltip = true; _hideFormulaTooltip(); return;
    }
    if (_isPricingRow(row)) {
      if (_globalTooltipState === 'on-formula') {
        _suppressPricingTooltip = true; _showFormulaTooltip(e, row);
      } else {
        _suppressPricingTooltip = false; _hideFormulaTooltip();
      }
    } else {
      _suppressPricingTooltip = false; _showFormulaTooltip(e, row);
    }
  });

  area.addEventListener('mousemove', e => {
    const tt = document.getElementById('formula-tooltip');
    if (!tt || tt.style.display === 'none') return;
    const row = e.target.closest('tr.calc-grp-row');
    if (!row) return;
    _positionFormulaTooltip(e, tt);
  });

  area.addEventListener('mouseout', e => {
    const row = e.target.closest('tr.calc-grp-row');
    if (!row) return;
    if (row.contains(e.relatedTarget)) return;
    _hideFormulaTooltip();
    _suppressPricingTooltip = false;
  });

  // Each click advances the page-level tooltip state. Inert while Tips is off:
  // otherwise a stray click on a row would bring back the very panel the user
  // switched off, through a control they cannot see.
  area.addEventListener('click', e => {
    if (!tipsEnabled) return;
    const row = e.target.closest('tr.calc-grp-row');
    if (!row) return;

    if (_globalTooltipState === 'off') {
      _globalTooltipState = 'on';
    } else if (_globalTooltipState === 'on-formula') {
      _globalTooltipState = 'off';
      _hideFormulaTooltip(); _hidePricingTooltips();
    } else { // 'on'
      if (_isPricingRow(row)) {
        _globalTooltipState = 'on-formula';
        _hidePricingTooltips(); _showFormulaTooltip(e, row);
      } else {
        _globalTooltipState = 'off';
        _hideFormulaTooltip();
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', _initFormulaTooltip);

// ── Chassis config panel ──────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  const chLen = document.getElementById('f-ch-length');
  if (chLen) chLen.addEventListener('input', () => { chLen.dataset.userTouched = '1'; scheduleCalc(); });
  const liftCnt = document.getElementById('f-ch-lift-count');
  if (liftCnt) liftCnt.addEventListener('change', () => { _updateChassisCounts(); scheduleCalc(); });
  ['f-ch-suspension','f-ch-lift-type','f-ch-brake','f-ch-tyre','f-ch-rim'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', scheduleCalc);
  });

  // Restore last active config tab
  const savedTab = localStorage.getItem('cfg_tab') || 'body';
  switchCfgTab(savedTab);

  // ── Inline recipe edit ────────────────────────────────────────────
  let _inlineSkinItems   = [];  // [{ing_id, name, qty, price_std, price_kzn}]
  let _inlineTapingBlock = null;  // full block object from _calcTapingBlocks

  window.openInlineSkinEdit = function() {
    const modal = document.getElementById('modal-section-price');
    const bomId = modal.dataset.bomId;
    const row   = bomData.find(b => String(b.id) === String(bomId));
    if (!row?.skin_formula_items) return;
    _inlineSkinItems = row.skin_formula_items.map(it => ({ ...it }));
    document.getElementById('inline-skin-formula-name').textContent =
      '◎ ' + (row.skin_formula_name || 'Skin Formula') + ' · ' + (row.skin_formula_region || 'standard').toUpperCase();
    const tbody = document.getElementById('inline-skin-tbody');
    tbody.innerHTML = _inlineSkinItems.map((it, i) => `
      <tr style="border-bottom:1px solid rgba(48,54,61,.4)">
        <td style="padding:6px 8px 6px 0;color:var(--text-dim)">${escHtml(it.name)}</td>
        <td style="padding:6px 8px;text-align:right;font-family:var(--font-mono);color:var(--text-dim)">${it.qty.toFixed(4)}</td>
        <td style="padding:6px 8px;text-align:right">
          <input type="number" step="0.01" min="0" value="${it.price_std}"
            style="width:90px;font-family:var(--font-mono);font-size:12px;text-align:right;background:var(--bg-input);border:1px solid var(--border);border-radius:4px;padding:3px 6px;color:var(--text)"
            data-idx="${i}" data-field="price_std" oninput="updateInlineSkinRow(this)"/>
        </td>
        <td style="padding:6px 8px;text-align:right">
          <input type="number" step="0.01" min="0" value="${it.price_kzn}"
            style="width:90px;font-family:var(--font-mono);font-size:12px;text-align:right;background:var(--bg-input);border:1px solid var(--border);border-radius:4px;padding:3px 6px;color:var(--text)"
            data-idx="${i}" data-field="price_kzn" oninput="updateInlineSkinRow(this)"/>
        </td>
      </tr>`).join('');
    document.getElementById('modal-inline-skin-edit').classList.remove('hidden');
  };

  window.updateInlineSkinRow = function(input) {
    const idx   = parseInt(input.dataset.idx);
    const field = input.dataset.field;
    _inlineSkinItems[idx][field] = parseFloat(input.value) || 0;
  };

  window.saveInlineSkinEdit = async function() {
    try {
      await Promise.all(_inlineSkinItems.map(it =>
        api('PUT', `/api/skin-formula-ingredients/${it.ing_id}/inline-price`, {
          price_standard: it.price_std,
          price_kzn:      it.price_kzn,
        })
      ));
      closeModal('modal-inline-skin-edit');
      closeModal('modal-section-price');
      toast('Skin formula prices saved', 'success');
      await loadBOM({ preserveInputs: true });
      if (bomData.length) runCalc();
    } catch(e) {
      toast('Save failed: ' + e.message, 'error');
    }
  };

  window.openInlineTapingEdit = function() {
    const modal = document.getElementById('modal-section-price');
    const bomId = modal.dataset.bomId;
    const row   = bomData.find(b => String(b.id) === String(bomId));
    if (!row?.taping_block_id) return;
    _inlineTapingBlock = _calcTapingBlocks.find(b => b.id === row.taping_block_id);
    if (!_inlineTapingBlock) return;
    document.getElementById('inline-taping-block-name').textContent =
      '⊡ ' + _inlineTapingBlock.name;
    const tbody = document.getElementById('inline-taping-tbody');
    tbody.innerHTML = _inlineTapingBlock.items.map((it, i) => {
      const price = it.price_source === 'sap' && it.price_sap != null ? it.price_sap : it.price_per_unit;
      const line  = it.m2 * price * it.quantity;
      const isSap = it.price_source === 'sap';
      return `<tr style="border-bottom:1px solid rgba(48,54,61,.4)">
        <td style="padding:6px 8px 6px 0;color:var(--text-dim)">${escHtml(it.item_name)}</td>
        <td style="padding:6px 8px;text-align:right;font-family:var(--font-mono);color:var(--text-dim)">${it.m2.toFixed(4)}</td>
        <td style="padding:6px 8px;text-align:right">
          <input type="number" step="1" min="0" value="${it.quantity}"
            style="width:60px;font-family:var(--font-mono);font-size:12px;text-align:right;background:var(--bg-input);border:1px solid var(--border);border-radius:4px;padding:3px 6px;color:var(--text)"
            data-item-id="${it.id}" data-field="quantity" oninput="updateInlineTapingRow(this)"/>
        </td>
        <td style="padding:6px 8px;text-align:right">
          ${isSap
            ? `<span style="font-family:var(--font-mono);font-size:12px;color:var(--text-dim)" title="SAP priced — edit via Taping Blocks admin">R ${price.toFixed(2)} (SAP)</span>`
            : `<input type="number" step="0.01" min="0" value="${it.price_per_unit}"
                style="width:90px;font-family:var(--font-mono);font-size:12px;text-align:right;background:var(--bg-input);border:1px solid var(--border);border-radius:4px;padding:3px 6px;color:var(--text)"
                data-item-id="${it.id}" data-field="price_per_unit" oninput="updateInlineTapingRow(this)"/>`}
        </td>
        <td style="padding:6px 0;text-align:right;font-family:var(--font-mono);color:var(--text-dim)" id="inline-tap-line-${it.id}">R ${line.toFixed(4)}</td>
      </tr>`;
    }).join('');
    document.getElementById('modal-inline-taping-edit').classList.remove('hidden');
  };

  window.updateInlineTapingRow = function(input) {
    const itemId = parseInt(input.dataset.itemId);
    const field  = input.dataset.field;
    const it = _inlineTapingBlock.items.find(x => x.id === itemId);
    if (!it) return;
    it[field] = parseFloat(input.value) || 0;
    const price = it.price_source === 'sap' && it.price_sap != null ? it.price_sap : it.price_per_unit;
    const line  = it.m2 * price * it.quantity;
    const el = document.getElementById(`inline-tap-line-${itemId}`);
    if (el) el.textContent = 'R ' + line.toFixed(4);
  };

  window.saveInlineTapingEdit = async function() {
    const editableItems = _inlineTapingBlock.items;
    try {
      await Promise.all(editableItems.map(it =>
        api('PUT', `/api/taping-block-items/${it.id}/inline-price`, {
          price_per_unit: it.price_per_unit,
          quantity:       it.quantity,
        })
      ));
      // Refresh cached taping blocks so the tooltip updates too
      try { _calcTapingBlocks = await api('GET', '/api/taping-blocks'); } catch(e) {}
      closeModal('modal-inline-taping-edit');
      closeModal('modal-section-price');
      toast('Taping block prices saved', 'success');
      await loadBOM({ preserveInputs: true });
      if (bomData.length) runCalc();
    } catch(e) {
      toast('Save failed: ' + e.message, 'error');
    }
  };

  // ── Skin formula row tooltip ──────────────────────────────────────
  const skinTip = document.createElement('div');
  skinTip.id = 'skin-tip';
  document.body.appendChild(skinTip);

  function buildSkinTip(name, region, items) {
    const useKzn = region === 'kzn';
    const useSap = region === 'sap';
    let total = 0;
    let anySap = false;
    const rows = items.map(it => {
      // Mirror app/services.py:_compute_skin_formula_cost
      let price, usingSap;
      if (useSap) {
        usingSap = it.price_sap != null;
        price = usingSap ? it.price_sap : it.price_std;
      } else {
        usingSap = it.price_source === 'sap' && it.price_sap != null;
        price = usingSap ? it.price_sap : (useKzn ? it.price_kzn : it.price_std);
      }
      if (usingSap) anySap = true;
      const line  = price * it.qty;
      total += line;
      const tag = usingSap && !useSap
        ? ' <span style="font-size:9px;color:#f0a500;letter-spacing:.4px" title="Using SAP price">SAP</span>'
        : '';
      return `<tr>
        <td>${escHtml(it.name)}${tag}</td>
        <td>${it.qty.toFixed(4)}</td>
        <td>R ${price.toFixed(2)}</td>
        <td>R ${line.toFixed(4)}</td>
      </tr>`;
    }).join('');
    const priceCol = useSap ? 'SAP Price' : useKzn ? 'KZN Price' : 'Std Price';
    const sapNote = useSap
      ? '<div style="font-size:10px;color:var(--text-dim);margin-top:6px">All ingredients priced from SAP last purchase price.</div>'
      : anySap
      ? '<div style="font-size:10px;color:var(--text-dim);margin-top:6px">Some ingredients use SAP price (overrides regional).</div>'
      : '';
    return `
      <div class="tip-title">◎ SKIN &nbsp;·&nbsp; ${escHtml(name)} &nbsp;·&nbsp; ${region.toUpperCase()}</div>
      <table>
        <thead><tr>
          <th>Ingredient</th><th>Qty/m²</th><th>${priceCol}</th><th>Line</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr>
          <td colspan="3">Total per m²</td>
          <td>R ${total.toFixed(4)}</td>
        </tr></tfoot>
      </table>${sapNote}`;
  }

  let _skinTipTarget = null;
  document.addEventListener('mouseover', e => {
    const row = e.target.closest('tr.bom-skin-row');
    if (!row || !row.dataset.skinItems) return;
    if (_suppressPricingTooltip) return;
    if (row === _skinTipTarget) return;
    _skinTipTarget = row;
    try {
      const items  = JSON.parse(row.dataset.skinItems);
      const name   = row.dataset.skinName   || '';
      const region = row.dataset.skinRegion || 'standard';
      skinTip.innerHTML = buildSkinTip(name, region, items);
      skinTip.classList.add('visible');
    } catch(e) {}
  });

  document.addEventListener('mousemove', e => {
    if (!skinTip.classList.contains('visible')) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const tw = skinTip.offsetWidth + 16, th = skinTip.offsetHeight + 16;
    const x = e.clientX + 16 + tw > vw ? e.clientX - tw : e.clientX + 16;
    const y = e.clientY + 16 + th > vh ? e.clientY - th - 8 : e.clientY + 16;
    skinTip.style.left = x + 'px';
    skinTip.style.top  = y + 'px';
  });

  document.addEventListener('mouseout', e => {
    const row = e.target.closest('tr.bom-skin-row');
    if (row && !row.contains(e.relatedTarget)) {
      skinTip.classList.remove('visible');
      _skinTipTarget = null;
    }
  });

  // ── Taping block row tooltip ──────────────────────────────────────
  const tapingTip = document.createElement('div');
  tapingTip.id = 'taping-tip';
  tapingTip.style.display = 'none';
  document.body.appendChild(tapingTip);

  function buildTapingTip(block) {
    if (!block) return '';
    let total = 0;
    const rows = block.items.map(it => {
      const price = it.price_source === 'sap' && it.price_sap != null
        ? it.price_sap : it.price_per_unit;
      const line = it.m2 * price * (it.quantity || 0);
      total += line;
      return `<tr>
        <td style="padding:2px 8px 2px 0">${escHtml(it.item_name)}</td>
        <td style="padding:2px 8px;text-align:right;font-family:var(--font-mono)">${it.m2.toFixed(4)}</td>
        <td style="padding:2px 8px;text-align:right;font-family:var(--font-mono)">${it.quantity}</td>
        <td style="padding:2px 8px;text-align:right;font-family:var(--font-mono)">R ${price.toFixed(2)}</td>
        <td style="padding:2px 0;text-align:right;font-family:var(--font-mono)">R ${line.toFixed(4)}</td>
      </tr>`;
    }).join('');
    return `
      <div style="font-weight:700;color:#f0a500;margin-bottom:8px;letter-spacing:.3px">⊡ TAPING &nbsp;·&nbsp; ${escHtml(block.name)}</div>
      <table style="width:100%;border-collapse:collapse;color:var(--text)">
        <thead><tr style="color:var(--text-dim);font-size:11px;border-bottom:1px solid rgba(240,165,0,.3)">
          <th style="padding:2px 8px 4px 0;text-align:left">Item</th>
          <th style="padding:2px 8px 4px;text-align:right">M²</th>
          <th style="padding:2px 8px 4px;text-align:right">Qty</th>
          <th style="padding:2px 8px 4px;text-align:right">Price/m²</th>
          <th style="padding:2px 0 4px;text-align:right">Line</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr style="border-top:1px solid rgba(240,165,0,.3);font-weight:600;color:#f0a500">
          <td colspan="4" style="padding:4px 8px 0 0">Total per block</td>
          <td style="padding:4px 0 0;text-align:right;font-family:var(--font-mono)">R ${total.toFixed(4)}</td>
        </tr></tfoot>
      </table>`;
  }

  let _tapingTipTarget = null;
  document.addEventListener('mouseover', e => {
    const row = e.target.closest('tr.bom-taping-row');
    if (!row || !row.dataset.tapingId) return;
    if (_suppressPricingTooltip) return;
    if (row === _tapingTipTarget) return;
    _tapingTipTarget = row;
    const block = _calcTapingBlocks.find(b => String(b.id) === row.dataset.tapingId);
    if (!block) return;
    tapingTip.innerHTML = buildTapingTip(block);
    tapingTip.style.display = 'block';
  });

  document.addEventListener('mousemove', e => {
    if (tapingTip.style.display === 'none') return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const tw = tapingTip.offsetWidth + 16, th = tapingTip.offsetHeight + 16;
    const x = e.clientX + 16 + tw > vw ? e.clientX - tw : e.clientX + 16;
    const y = e.clientY + 16 + th > vh ? e.clientY - th - 8 : e.clientY + 16;
    tapingTip.style.left = x + 'px';
    tapingTip.style.top  = y + 'px';
  });

  document.addEventListener('mouseout', e => {
    const row = e.target.closest('tr.bom-taping-row');
    if (row && !row.contains(e.relatedTarget)) {
      tapingTip.style.display = 'none';
      _tapingTipTarget = null;
    }
  });

  // ── Floor plate row tooltip ───────────────────────────────────────
  const floorTip = document.createElement('div');
  floorTip.id = 'floor-tip';
  floorTip.style.display = 'none';
  document.body.appendChild(floorTip);

  function buildFloorTip(plate) {
    if (!plate) return '';
    let rawTotal = 0;
    const rows = plate.items.map(it => {
      const price = it.price_source === 'sap' && it.price_sap != null
        ? it.price_sap : it.price_per_unit;
      const line = it.m2 * price * (it.quantity || 0);
      rawTotal += line;
      return `<tr>
        <td style="padding:2px 8px 2px 0">${escHtml(it.item_name)}</td>
        <td style="padding:2px 8px;text-align:right;font-family:var(--font-mono)">${it.m2.toFixed(4)}</td>
        <td style="padding:2px 8px;text-align:right;font-family:var(--font-mono)">${it.quantity}</td>
        <td style="padding:2px 8px;text-align:right;font-family:var(--font-mono)">R ${price.toFixed(2)}</td>
        <td style="padding:2px 0;text-align:right;font-family:var(--font-mono)">R ${line.toFixed(4)}</td>
      </tr>`;
    }).join('');

    // Build formula row if present
    let formulaHtml = '';
    if (plate.price_formula) {
      try {
        const steps = JSON.parse(plate.price_formula);
        let result = rawTotal;
        let expr = `R ${rawTotal.toFixed(2)}`;
        for (const s of steps) {
          const v = parseFloat(s.val);
          if (!v) continue;
          if (s.op === '/') { result /= v; expr += ` ÷ ${v}`; }
          else               { result *= v; expr += ` × ${v}`; }
        }
        formulaHtml = `
          <tr style="border-top:1px solid rgba(61,153,112,.2)">
            <td colspan="4" style="padding:3px 8px 2px 0;font-size:11px;color:var(--text-dim)">Formula</td>
            <td style="padding:3px 0 2px;text-align:right;font-family:var(--font-mono);font-size:11px;color:var(--text-dim)">${expr.replace(/R [0-9.]+/, '')}</td>
          </tr>
          <tr style="font-weight:700">
            <td colspan="4" style="padding:2px 8px 0 0;color:#3d9970">Effective price</td>
            <td style="padding:2px 0 0;text-align:right;font-family:var(--font-mono);color:#3d9970">R ${result.toFixed(4)}</td>
          </tr>`;
      } catch(e) {}
    }

    const totalLabel = plate.price_formula ? 'Raw total' : 'Total per assembly';
    return `
      <div style="font-weight:700;color:#3d9970;margin-bottom:8px;letter-spacing:.3px">⊞ FLOOR PLATE &nbsp;·&nbsp; ${escHtml(plate.name)}</div>
      <table style="width:100%;border-collapse:collapse;color:var(--text)">
        <thead><tr style="color:var(--text-dim);font-size:11px;border-bottom:1px solid rgba(61,153,112,.3)">
          <th style="padding:2px 8px 4px 0;text-align:left">Item</th>
          <th style="padding:2px 8px 4px;text-align:right">M²</th>
          <th style="padding:2px 8px 4px;text-align:right">Qty</th>
          <th style="padding:2px 8px 4px;text-align:right">Price/m²</th>
          <th style="padding:2px 0 4px;text-align:right">Line</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr style="border-top:1px solid rgba(61,153,112,.3);font-weight:600;color:#3d9970">
            <td colspan="4" style="padding:4px 8px 0 0">${totalLabel}</td>
            <td style="padding:4px 0 0;text-align:right;font-family:var(--font-mono)">R ${rawTotal.toFixed(4)}</td>
          </tr>
          ${formulaHtml}
        </tfoot>
      </table>`;
  }

  let _floorTipTarget = null;
  document.addEventListener('mouseover', e => {
    const row = e.target.closest('tr.bom-floor-row');
    if (!row || !row.dataset.floorId) return;
    if (_suppressPricingTooltip) return;
    if (row === _floorTipTarget) return;
    _floorTipTarget = row;
    const plate = _calcFloorPlates.find(p => String(p.id) === row.dataset.floorId);
    if (!plate) return;
    floorTip.innerHTML = buildFloorTip(plate);
    floorTip.style.display = 'block';
  });

  document.addEventListener('mousemove', e => {
    if (floorTip.style.display === 'none') return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const tw = floorTip.offsetWidth + 16, th = floorTip.offsetHeight + 16;
    const x = e.clientX + 16 + tw > vw ? e.clientX - tw : e.clientX + 16;
    const y = e.clientY + 16 + th > vh ? e.clientY - th - 8 : e.clientY + 16;
    floorTip.style.left = x + 'px';
    floorTip.style.top  = y + 'px';
  });

  document.addEventListener('mouseout', e => {
    const row = e.target.closest('tr.bom-floor-row');
    if (row && !row.contains(e.relatedTarget)) {
      floorTip.style.display = 'none';
      _floorTipTarget = null;
    }
  });

  // ── Mounting cleat row tooltip ────────────────────────────────────
  const cleatTip = document.createElement('div');
  cleatTip.id = 'cleat-tip';
  cleatTip.style.display = 'none';
  document.body.appendChild(cleatTip);

  function buildCleatTip(cleat) {
    if (!cleat) return '';
    let total = 0;
    const rows = cleat.items.map(it => {
      const price = it.price_source === 'sap' && it.price_sap != null ? it.price_sap : it.price_per_unit;
      const line = it.m2 * price * (it.quantity || 0);
      total += line;
      return `<tr>
        <td style="padding:2px 8px 2px 0">${escHtml(it.item_name)}</td>
        <td style="padding:2px 8px;text-align:right;font-family:var(--font-mono)">${it.m2.toFixed(4)}</td>
        <td style="padding:2px 8px;text-align:right;font-family:var(--font-mono)">${it.quantity}</td>
        <td style="padding:2px 8px;text-align:right;font-family:var(--font-mono)">R ${price.toFixed(2)}</td>
        <td style="padding:2px 0;text-align:right;font-family:var(--font-mono)">R ${line.toFixed(4)}</td>
      </tr>`;
    }).join('');
    return `<div style="font-weight:700;color:#4a90d9;margin-bottom:8px;letter-spacing:.3px">⊟ MOUNTING CLEAT &nbsp;·&nbsp; ${escHtml(cleat.name)}</div>
      <table style="width:100%;border-collapse:collapse;color:var(--text)">
        <thead><tr style="color:var(--text-dim);font-size:11px;border-bottom:1px solid rgba(74,144,217,.3)">
          <th style="padding:2px 8px 4px 0;text-align:left">Item</th>
          <th style="padding:2px 8px 4px;text-align:right">M²</th>
          <th style="padding:2px 8px 4px;text-align:right">Qty</th>
          <th style="padding:2px 8px 4px;text-align:right">Price/m²</th>
          <th style="padding:2px 0 4px;text-align:right">Line</th>
        </tr></thead><tbody>${rows}</tbody>
        <tfoot><tr style="border-top:1px solid rgba(74,144,217,.3);font-weight:600;color:#4a90d9">
          <td colspan="4" style="padding:4px 8px 0 0">Total per cleat</td>
          <td style="padding:4px 0 0;text-align:right;font-family:var(--font-mono)">R ${total.toFixed(4)}</td>
        </tr></tfoot></table>`;
  }

  let _cleatTipTarget = null;
  document.addEventListener('mouseover', e => {
    const row = e.target.closest('tr.bom-cleat-row');
    if (!row || !row.dataset.cleatId) return;
    if (_suppressPricingTooltip) return;
    if (row === _cleatTipTarget) return;
    _cleatTipTarget = row;
    const cleat = _calcCleats.find(c => String(c.id) === row.dataset.cleatId);
    if (!cleat) return;
    cleatTip.innerHTML = buildCleatTip(cleat);
    cleatTip.style.display = 'block';
  });

  document.addEventListener('mousemove', e => {
    if (cleatTip.style.display === 'none') return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const tw = cleatTip.offsetWidth + 16, th = cleatTip.offsetHeight + 16;
    const x = e.clientX + 16 + tw > vw ? e.clientX - tw : e.clientX + 16;
    const y = e.clientY + 16 + th > vh ? e.clientY - th - 8 : e.clientY + 16;
    cleatTip.style.left = x + 'px';
    cleatTip.style.top  = y + 'px';
  });

  document.addEventListener('mouseout', e => {
    const row = e.target.closest('tr.bom-cleat-row');
    if (row && !row.contains(e.relatedTarget)) {
      cleatTip.style.display = 'none';
      _cleatTipTarget = null;
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// v1.42 — Paste body options + dims from Excel (Calculator 1 only)
// ═══════════════════════════════════════════════════════════════════════════
// Nadie's flow: copy the settings block in the GRP costings workbook (Excel
// puts TSV on the clipboard), paste into the modal, review the preview, Apply.
// Application routes through the SAME primitives the manual gestures use —
// bodyOptionSelections writes + _applyInsulationCopyZero for pair switches
// (the exact sequence both the flat panel's radio handler and the v2 draft
// tree's bound-flag handler run), the /api/bom variable_value PUT + _pinBodyVar
// for thickness, and the renderer's own door-type control for DRD/SRD — so the
// result is indistinguishable from hand-clicking on BOTH renderers. Nothing in
// this section modifies existing handler logic.

const _XP_DIM_FIELDS = { LENGTH: 'f-length', WIDTH: 'f-width', HEIGHT: 'f-height' };
let _xpApplying = false;   // one apply at a time — the preview keeps Apply disabled while set

function _xpNum(cell) {
  const t = String(cell == null ? '' : cell).trim().replace(',', '.');
  return /^-?\d+(?:\.\d+)?$/.test(t) ? parseFloat(t) : null;
}

function _xpMm(v) { return `${Math.round(v * 1000)} mm`; }

// TSV → [{label, numerics[], yn}] — never throws on malformed input.
function parseExcelPaste(text) {
  const rows = [];
  String(text || '').split(/\r?\n/).forEach(line => {
    if (!line.trim()) return;
    const cells = line.split('\t');
    const labelIdx = cells.findIndex(c => c && c.trim());
    if (labelIdx < 0) return;
    const label = cells[labelIdx].trim().toUpperCase();
    const rest = cells.slice(labelIdx + 1);
    const numerics = rest.map(_xpNum).filter(v => v != null);
    const yn = rest.map(c => String(c == null ? '' : c).trim().toUpperCase())
                   .find(c => c === 'Y' || c === 'N') || null;
    rows.push({ label, numerics, yn });
  });
  return rows;
}

// Is there a rendered control for this row in the active panel (either renderer)?
function _xpRowRendered(id) {
  const bid = String(id);
  if (document.querySelector(`#body-options-list input[data-bom-id='${bid}']`)) return true;
  return [...document.querySelectorAll('#body-options-list [data-draft-flag-mids]')]
    .some(el => (el.dataset.draftFlagMids || '').split(',').includes(bid));
}

// Door token from a CONTROL label. The v2 folder labels read "DRD DOORS" /
// "SRD DOORS", which _doorFromSelectorName (exact-name / DOUBLE / SINGLE) does
// not match — a word-boundary token check covers both vocabularies.
function _xpDoorFromLabel(text) {
  const n = (text || '').toUpperCase();
  if (/\bDRD\b/.test(n)) return 'DRD';
  if (/\bSRD\b/.test(n)) return 'SRD';
  return _doorFromSelectorName(text);
}

// Parsed rows → an apply plan against the CURRENT trailer's body-option rows.
// Pure read: builds actions, skips, and error chips; applies nothing.
// v1.53 — bodies whose panel renders from the Explorer DRAFT can have few or
// ZERO is_body_option rows (e.g. Manni RIGIDS CB: 104 BOM rows, 0 masters,
// every flag name-only). Labels that match no master row are therefore also
// matched against the current draft's flag / selectable-category / selectable-
// folder nodes by name; matched ones apply through the rendered panel's own
// inputs so radio clearing, branch restore, door carry and persistence behave
// exactly as manual clicks (the _xpEnsureDoor precedent).
// RT6 — Paste from Excel refuses a row that would select a choice the body family's insulation rule forbids: it is
// listed as skipped with the rule (the family's note) as its reason; every other row still applies.
function _xpRuleRefusal(label) {
  return { label, why: `refused — ${_ruleNoteOfBody() || "the body family's insulation rule forbids it"}`, refused: true };
}
function _xpFlagForbidden(fnode) {
  const bad = (bomData || []).filter(r => r.is_body_option && r.rule_forbidden);
  if (fnode.flagBindingId != null && bad.some(r => String(r.id) === String(fnode.flagBindingId))) return true;
  const nm = String(fnode.flagBindingName || fnode.label || '').trim().toUpperCase();
  return !!nm && bad.some(r => String(r.material_name || '').trim().toUpperCase() === nm);
}

function buildExcelPastePlan(rows) {
  const plan = { tid: document.getElementById('trailer-select')?.value || '',
                 dims: [], door: null, pairs: [], radios: [], ticks: [],
                 draftSelects: [], draftTicks: [], draftVars: [],
                 skipped: [], errors: [], anything: false };
  const opts = (bomData || []).filter(r => r.is_body_option && r.material_name);
  const byName = {};
  opts.forEach(r => {
    const k = r.material_name.trim().toUpperCase();
    (byName[k] = byName[k] || []).push(r);
  });

  // Draft-tree vocabulary — only when the draft panel is the active renderer.
  // Explorer labels are hand-typed and drift from the Excel wording in
  // whitespace ("ALU KICKPLATES" vs "ALU KICK PLATES"), so every lookup falls
  // back to a spaces-stripped key. Master matching above stays exact.
  const draft = _xpIsV2Panel() ? (_readSettingsDraft(plan.tid) || null) : null;
  const dnodes = (draft && draft.nodes && typeof draft.nodes === 'object') ? draft.nodes : {};
  const _squash = (s) => String(s || '').toUpperCase().replace(/\s+/g, '');
  const draftFlagsByName = {};   // NAME → flag node (first in tree order wins)
  const draftContByName = {};    // NAME → selectable category/folder node
  const _addKey = (map, key, n) => {
    const nm = (key || '').trim().toUpperCase();
    if (!nm) return;
    if (!(nm in map)) map[nm] = n;
    const sq = _squash(nm);
    if (!(sq in map)) map[sq] = n;
  };
  Object.values(dnodes).forEach(n => {
    if (!n) return;
    if (n.type === 'flag') {
      _addKey(draftFlagsByName, n.flagBindingName || n.label || '', n);
    } else if (n.type === 'category' && (n.selectionMode === 'radio' || n.selectionMode === 'tickbox')) {
      _addKey(draftContByName, n.sourceCategoryKey, n);
      _addKey(draftContByName, n.label, n);
    } else if (n.type === 'folder' && (n.folderMode === 'radio' || n.folderMode === 'tickbox')) {
      _addKey(draftContByName, n.label, n);
    }
  });
  const _dvLookup = (map, label) => map[label] || map[_squash(label)] || null;
  // v1.53 — {NAME} tokens this body's formulas reference: pasted thickness on
  // a draft flag applies only when the value would actually reach a formula.
  const draftWiredVarNames = draft ? _wiredFlagVarNames(bomData) : new Set();
  // v1.53.1 — a flag named after a MASTER body variable never parks a pasted
  // thickness in draftFlagVars: the value would never reach the calc (see
  // _draftFlagVariables) — the thickness belongs on the BOM row.
  const draftMasterVarNames = draft ? _masterBodyVarNameSet() : new Set();

  // Container/radio selections collect here first (with their DOM radio-group
  // key), then resolve below: dedupe, one-Y-per-radio-group, outermost first.
  const draftSelRecs = [];   // {node, kind, attr, value, label, groupKey|null, derived, explicitYn}
  const _contEntry = (n, derived) => {
    if (n.type === 'folder') {
      return { node: n, kind: 'folder', attr: 'data-draft-folder', value: String(n.id),
               label: n.label || 'folder', derived,
               groupKey: (n.folderMode === 'radio') ? `dff-${n.parentId || 'root'}` : null };
    }
    return { node: n, kind: 'cat', attr: 'data-draft-cat-key',
             value: n.sourceCategoryKey || n.label || '', label: n.label || n.sourceCategoryKey || '',
             derived, groupKey: (n.selectionMode === 'radio') ? `dfc-${n.parentId || 'root'}` : null };
  };
  // Selecting a node implies its selectable ancestors are on (an Excel Y means
  // "this option is quoted", so its branch must be active). Outermost first.
  const _deriveAncestors = (n) => {
    const chain = [];
    let cur = n.parentId ? dnodes[n.parentId] : null;
    while (cur) {
      if ((cur.type === 'folder' && (cur.folderMode === 'radio' || cur.folderMode === 'tickbox')) ||
          (cur.type === 'category' && (cur.selectionMode === 'radio' || cur.selectionMode === 'tickbox'))) {
        chain.unshift(_contEntry(cur, true));
      }
      cur = cur.parentId ? dnodes[cur.parentId] : null;
    }
    chain.forEach(e => draftSelRecs.push(e));
  };

  // A settings block never repeats a label — a duplicate is a stray copy; the
  // LAST line wins everywhere (preview and apply agree by construction).
  const byLabel = new Map();
  rows.forEach(r => byLabel.set(r.label, r));

  const pairRecs = {};    // gkey → {group, sides:{EPS:{row,yn,val}, PU:{...}}}
  const radioRecs = {};   // gkey → {group, sub, options:[{row,yn,label}]} — non-pair mutex subgroups
  const draftFlagRadioRecs = {};   // DOM group (dff-<pid>) → {options:[{node,name,yn,label}]}
  [...byLabel.values()].forEach(rw => {
    if (rw.label in _XP_DIM_FIELDS) {
      const v = rw.numerics.length ? rw.numerics[0] : null;   // FIRST numeric = internal size; second (cutting size) ignored
      if (v == null) plan.skipped.push({ label: rw.label, why: 'no numeric value — skipped' });
      else if (v <= 0 || v > 100) plan.skipped.push({ label: rw.label, why: `value ${v} out of range — skipped` });
      else plan.dims.push({ label: rw.label, field: _XP_DIM_FIELDS[rw.label], value: v });
      return;
    }
    const matches = byName[rw.label];
    if (!matches) {
      // v1.53 — draft-tree fallback: unbound flags, then selectable containers.
      const fnode = _dvLookup(draftFlagsByName, rw.label);
      if (fnode) {
        if (rw.yn == null) { plan.skipped.push({ label: rw.label, why: 'no Y/N cell — skipped' }); return; }
        // RT6 — a draft flag that selects a choice the family's rule forbids (bound to it, or named after it)
        if (rw.yn === 'Y' && _xpFlagForbidden(fnode)) { plan.skipped.push(_xpRuleRefusal(rw.label)); return; }
        const name = fnode.flagBindingName || fnode.label || '';
        // v1.53 — pasted thickness lands in draftFlagVars when some formula
        // on this body references {NAME}; otherwise the honest keep-note (a
        // name-only flag has no BOM template row, and an unreferenced value
        // would be a number the calc ignores). 0 = keep current, pair rules.
        const tv = rw.numerics.length ? rw.numerics[0] : null;
        if (tv != null && tv > 0) {
          if (draftMasterVarNames.has(String(name).trim().toUpperCase())) {
            plan.skipped.push({ label: `${rw.label} thickness`, why: 'master-bound — edit the body variable' });
          } else if (tv >= 1) {
            plan.skipped.push({ label: `${rw.label} thickness`, why: `thickness ${tv} out of range — selection applied, thickness kept` });
          } else if (draftWiredVarNames.has(String(name).trim().toUpperCase())) {
            plan.draftVars.push({ label: rw.label, name, value: tv });
          } else {
            plan.skipped.push({ label: `${rw.label} thickness`, why: 'no formula on this body references it — selection applied, thickness kept' });
          }
        }
        if ((fnode.flagMode || 'tickbox') === 'radio') {
          const gkey = `dff-${fnode.parentId || 'root'}`;
          const rec = (draftFlagRadioRecs[gkey] = draftFlagRadioRecs[gkey] || { options: [] });
          rec.options.push({ node: fnode, name, yn: rw.yn, label: rw.label });
        } else {
          if (rw.yn === 'Y') _deriveAncestors(fnode);
          plan.draftTicks.push({ label: rw.label, attr: 'data-draft-flag', value: name, on: rw.yn === 'Y' });
        }
        return;
      }
      const cnode = _dvLookup(draftContByName, rw.label);
      if (cnode) {
        if (rw.yn == null) { plan.skipped.push({ label: rw.label, why: 'no Y/N cell — skipped' }); return; }
        const entry = _contEntry(cnode, false);
        if (entry.groupKey) {           // radio container: Y selects, N alone leaves it
          entry.explicitYn = rw.yn;
          entry.label = rw.label;
          if (rw.yn === 'Y') _deriveAncestors(cnode);
          draftSelRecs.push(entry);
        } else {                        // tickbox container: independent on/off
          if (rw.yn === 'Y') _deriveAncestors(cnode);
          plan.draftTicks.push({ label: rw.label, attr: entry.attr, value: entry.value, on: rw.yn === 'Y' });
        }
        return;
      }
      plan.skipped.push({ label: rw.label, why: 'not recognised — skipped' });
      return;
    }
    // A trailer can carry duplicate-named masters (v2 hides legacy copies) —
    // prefer the row that is a real EPS/PU pair member, then a rendered one.
    const row = matches.find(r => _insulationPairFor(r.id))
             || matches.find(r => _xpRowRendered(r.id))
             || matches[0];
    const pair = _insulationPairFor(row.id);
    if (pair) {
      const gkey = _boSubgroupKey(row);
      const side = (row.material_name || '').toUpperCase().includes('EPS') ? 'EPS' : 'PU';
      // Pasted thickness: 0 means "keep current" (copy-zero governs); negatives /
      // absurd magnitudes never reach the shared template (manual bv-edit parity).
      let val = rw.numerics.length ? rw.numerics[0] : null;
      if (val != null && (val < 0 || val >= 1)) {
        plan.skipped.push({ label: rw.label, why: `thickness ${val} out of range — selection applied, thickness kept` });
        val = null;
      }
      if (val === 0) val = null;
      const rec = (pairRecs[gkey] = pairRecs[gkey] || { gkey, group: row.body_option_group, sides: {} });
      rec.sides[side] = { row, yn: rw.yn, val };
      return;
    }
    // Door-type selector / master rows (material_name = the group, or a
    // DOUBLE/SINGLE selector) must never take the tick path — the door is
    // driven via the renderer's own control, keyed off the pair Y rows.
    if (_DRDSR_TOGGLE_GROUPS.includes(row.body_option_group) || _doorFromSelectorName(row.material_name)) {
      plan.skipped.push({ label: rw.label, why: 'door-type row — the door follows the DRD/SRD insulation Y' });
      return;
    }
    if (rw.yn == null) { plan.skipped.push({ label: rw.label, why: 'no Y/N cell — skipped' }); return; }
    // RT6 — a Y on a choice the family's rule forbids is refused (an N on it changes nothing, so it applies)
    if (rw.yn === 'Y' && matches.some(r => r.rule_forbidden)) { plan.skipped.push(_xpRuleRefusal(rw.label)); return; }
    // Non-pair rows inside a mutex subgroup (radio semantics in both renderers)
    // must not be applied as independent ticks — collect and resolve per group.
    const gkey = _boSubgroupKey(row);
    const sub = row.body_option_subgroup || '';
    const siblings = sub ? opts.filter(r => _boSubgroupKey(r) === gkey) : [];
    if (sub && siblings.length > 1) {
      const rec = (radioRecs[gkey] = radioRecs[gkey] || { gkey, group: row.body_option_group, sub, options: [] });
      rec.options.push({ row, yn: rw.yn, label: rw.label });
      return;
    }
    plan.ticks.push({ label: rw.label, rows: matches, on: rw.yn === 'Y' });
  });

  // Resolve each EPS/PU pair: the Y side wins; both-Y = data error (chip +
  // exclude, everything else still applies); both-N / no-Y = untouched.
  const doorActions = [];
  Object.values(pairRecs).forEach(rec => {
    const yes = ['EPS', 'PU'].filter(s => rec.sides[s] && rec.sides[s].yn === 'Y');
    const isDoor = _DRDSR_TOGGLE_GROUPS.includes(rec.group);
    if (yes.length === 2) { plan.errors.push({ label: `${rec.group} insulation`, why: 'both EPS and PU marked Y — group skipped' }); return; }
    if (yes.length === 0) { plan.skipped.push({ label: `${rec.group} insulation`, why: 'no Y side — left unchanged' }); return; }
    // RT6 — a side the family's rule forbids is REFUSED: listed as skipped, with the rule as its reason
    if (rec.sides[yes[0]].row.rule_forbidden) { plan.skipped.push(_xpRuleRefusal(`${rec.group} ${yes[0]}`)); return; }
    const chosen = rec.sides[yes[0]];
    const action = { group: rec.group, side: yes[0], row: chosen.row, thickness: chosen.val };
    if (isDoor) doorActions.push(action); else plan.pairs.push(action);
  });

  // Non-pair mutex subgroups: exactly one Y selects it; several Y = data error.
  Object.values(radioRecs).forEach(rec => {
    const yes = rec.options.filter(o => o.yn === 'Y');
    if (yes.length > 1) { plan.errors.push({ label: `${rec.group} · ${rec.sub}`, why: 'more than one option marked Y — group skipped' }); return; }
    if (!yes.length) { plan.skipped.push({ label: `${rec.group} · ${rec.sub}`, why: 'no Y option — left unchanged' }); return; }
    plan.radios.push({ label: yes[0].label, row: yes[0].row, gkey: rec.gkey });
  });

  // Door type follows the pairs: Y in exactly one of DRD/SRD selects that door;
  // Y in both is a data error — skip BOTH door groups, apply the rest.
  if (doorActions.length === 2) {
    plan.errors.push({ label: 'Door type', why: 'Y in BOTH DRD and SRD — door groups skipped' });
  } else if (doorActions.length === 1) {
    plan.door = doorActions[0];
  }

  // v1.53 — resolve draft flag radio groups (one Y wins; several Y = data
  // error; no Y = untouched), deriving each winner's selectable ancestors so
  // the containing branch (e.g. the DRD DOORS folder) switches with it.
  Object.values(draftFlagRadioRecs).forEach(rec => {
    const yes = rec.options.filter(o => o.yn === 'Y');
    if (yes.length > 1) {
      plan.errors.push({ label: yes.map(o => o.label).join(' / '), why: 'more than one option marked Y in this radio group — group skipped' });
      return;
    }
    if (!yes.length) {
      plan.skipped.push({ label: rec.options.map(o => o.label).join(' / '), why: 'no Y option in this radio group — left unchanged' });
      return;
    }
    const chosen = yes[0];
    _deriveAncestors(chosen.node);
    draftSelRecs.push({ node: chosen.node, kind: 'flag', attr: 'data-draft-flag',
                        value: chosen.name, label: chosen.label, derived: false,
                        groupKey: `dff-${chosen.node.parentId || 'root'}` });
  });

  // Dedupe (first occurrence wins — ancestors land before dependents), then
  // reject radio groups asked to select TWO different members (e.g. Y options
  // under both DRD and SRD): drop the whole group, keep everything else.
  const seenSel = new Set();
  const deduped = [];
  draftSelRecs.forEach(e => {
    const k = `${e.attr}|${String(e.value).trim().toUpperCase()}`;
    if (seenSel.has(k)) return;
    seenSel.add(k);
    deduped.push(e);
  });
  const badGroups = new Set();
  const byGroup = {};
  deduped.forEach(e => {
    if (!e.groupKey) return;
    (byGroup[e.groupKey] = byGroup[e.groupKey] || []).push(e);
  });
  const droppedNodeIds = new Set();
  Object.entries(byGroup).forEach(([gkey, entries]) => {
    if (new Set(entries.map(e => e.node.id)).size > 1) {
      badGroups.add(gkey);
      entries.forEach(e => droppedNodeIds.add(String(e.node.id)));
      plan.errors.push({ label: entries.map(e => e.label).join(' / '),
                         why: 'the pasted options need BOTH sides of one radio group — group skipped' });
    }
  });
  // A dropped container takes its branch's selections with it ("group
  // skipped" includes the contents of both branches).
  const _inDroppedBranch = (n) => {
    let cur = n;
    while (cur) {
      if (droppedNodeIds.has(String(cur.id))) return true;
      cur = cur.parentId ? dnodes[cur.parentId] : null;
    }
    return false;
  };
  plan.draftSelects = deduped
    .filter(e => (!e.groupKey || !badGroups.has(e.groupKey)) && !_inDroppedBranch(e.node))
    .map(e => ({ label: e.label, attr: e.attr, value: e.value, kind: e.kind, derived: !!e.derived }));
  plan.draftTicks = plan.draftTicks.filter(t => {
    const n = t.attr === 'data-draft-flag' ? _dvLookup(draftFlagsByName, String(t.label).trim().toUpperCase()) : null;
    return !(n && _inDroppedBranch(n));
  });

  plan.anything = !!(plan.dims.length || plan.pairs.length || plan.radios.length || plan.ticks.length
                     || plan.door || plan.draftSelects.length || plan.draftTicks.length
                     || plan.draftVars.length);
  return plan;
}

// ── Apply primitives (shared by both renderers) ─────────────────────────────

function _xpIsV2Panel() {
  // "The draft renderer owns the panel" — true when ANY draft control is
  // rendered. v1.53: a draft can consist of nothing but plain categories and
  // name-only flags (no selectable folders, no bound flags), so testing only
  // the folder/bound attributes silently disabled the draft paste vocabulary
  // on exactly the masterless bodies it exists for. The flat renderer emits
  // data-bom-id inputs and none of these attributes — no false positives.
  return !!document.querySelector(
    '#body-options-list [data-draft-folder], #body-options-list [data-draft-flag-mids], ' +
    '#body-options-list [data-draft-flag], #body-options-list [data-draft-cat], ' +
    '#body-options-list [data-draft-cat-masterless]');
}

function _xpWaitFor(cond, ms) {
  return new Promise(res => {
    const t0 = Date.now();
    (function poll() {
      let ok = false;
      try { ok = !!cond(); } catch (_) {}
      if (ok) return res(true);
      if (Date.now() - t0 > ms) return res(false);
      setTimeout(poll, 60);
    })();
  });
}

// Make `grp` (DRD|SRD) the quoted rear door via the active renderer's own door
// control. Returns true when the door verifiably switched — the caller must
// not write door-pair thickness after a false. The v2 click handler is async
// fire-and-forget, so after the store-level settle we allow a short grace for
// its awaited carry-PUT chain to drain before our own writes on the same rows.
async function _xpEnsureDoor(grp) {
  if (drdSrdEnabled[grp] && _selectedRearDoor() === grp) return true;
  if (!_xpIsV2Panel()) {
    await onDrdSrdToggle(grp, true);   // flat pill handler — fully self-contained + awaited
    return true;
  }
  const controls = [
    ...document.querySelectorAll('#body-options-list input[data-draft-folder]'),
    ...document.querySelectorAll('#body-options-list input[data-draft-cat], #body-options-list input[data-draft-cat-masterless]'),
  ];
  const doorInput = controls.find(el => _xpDoorFromLabel(el.closest('label')?.textContent || '') === grp);
  if (!doorInput) {
    toast(`Door type could not be switched to ${grp} automatically — pick it by hand`, 'warn');
    return false;
  }
  if (!doorInput.checked) doorInput.click();
  const okDoor = await _xpWaitFor(() => drdSrdEnabled[grp] && _selectedRearDoor() === grp, 4000);
  await _xpWaitFor(() => {
    const p = _doorInsulationPair(grp);
    return !p || (Number(p.eps.variable_value) || 0) > 0 || (Number(p.pu.variable_value) || 0) > 0;
  }, 4000);
  await new Promise(r => setTimeout(r, 400));   // grace: carry PUTs are sequential-awaited inside the handler
  if (!okDoor) toast(`Door type did not settle on ${grp} — check the door selection`, 'warn');
  return okDoor;
}

// Select one side of an EPS/PU pair — the exact store-write + copy-zero
// sequence both renderers' own radio handlers run (the flat handler adds a
// switch-ALL-pairs confirmation modal; per-pair "No" semantics are what a
// paste wants, which is also precisely what the v2 tree handler does).
async function _xpSelectPairSide(row) {
  const gkey = _boSubgroupKey(row);
  bomData.forEach(it => {
    if (it.is_body_option && _boSubgroupKey(it) === gkey) bodyOptionSelections[String(it.id)] = false;
  });
  bodyOptionSelections[String(row.id)] = true;
  await _applyInsulationCopyZero(String(row.id));
  // Pin BOTH sides regardless of whether copy-zero acted — when the template
  // already matches, copy-zero no-ops and pins nothing, but an in-edit paste
  // still needs the pin refreshed or the recompute replays the SAVED values
  // (the N9936 frozen-figure mechanism, v1.42.1).
  const pair = _insulationPairFor(String(row.id));
  if (pair) {
    const other = String(pair.eps.id) === String(row.id) ? pair.pu : pair.eps;
    _pinBodyVar(row, Number(row.variable_value) || 0);
    _pinBodyVar(other, 0);
  }
}

// Pasted thickness (metres) onto a selected row — THIS quote only, like the
// manual bv-edit blur (RT2: its overlay, never the Body Template), plus the
// _pinBodyVar the carry/copy paths do (v1.42.1). Pin FIRST and
// unconditionally: the pin must reflect the pasted value even when the quote
// already holds it (edit-mode parity).
async function _xpSetThickness(row, v) {
  _pinBodyVar(row, v);
  if (row.variable_value != null && Math.abs(Number(row.variable_value) - v) < 1e-9) return false;
  _setQuoteVar(row, v);
  return true;
}

// Non-pair mutex subgroup (radio semantics): clear the group, select the Y row —
// the same store shape both renderers' radio handlers write; the shared tail
// re-render syncs the controls.
function _xpSelectRadio(action) {
  bomData.forEach(it => {
    if (it.is_body_option && _boSubgroupKey(it) === action.gkey) bodyOptionSelections[String(it.id)] = false;
  });
  bodyOptionSelections[String(action.row.id)] = true;
}

// Independent tickbox (floor type / kick plates / any non-pair option).
// Flat panel: route through onBodyOptToggleChange (couplings + warning modal
// behave exactly as manual clicks). v2 tree: the bound-flag checkbox handler
// is a plain store write — replicated here; the shared tail re-renders.
function _xpSetTick(tick) {
  tick.rows.forEach(row => {
    const bid = String(row.id);
    if (!!bodyOptionSelections[bid] === tick.on) return;
    if (!_xpIsV2Panel()) {
      const el = document.querySelector(`#body-options-list input[type="checkbox"][data-bom-id="${bid}"]`);
      if (el) { el.checked = tick.on; onBodyOptToggleChange(el); return; }
      onBodyOptToggleChange({ dataset: { bomId: bid }, checked: tick.on });
      return;
    }
    bodyOptionSelections[bid] = tick.on;
  });
}

// ── v1.53 draft-tree apply primitives ────────────────────────────────────────
// Draft-matched actions drive the rendered panel's OWN inputs (found by their
// data attribute, matched case-insensitively) so the renderer's handlers run
// the radio clearing, branch restore/zero-out, door carry and persistence —
// the same philosophy as _xpEnsureDoor's v2 path.

function _xpFindDraftInput(attr, value) {
  const want = String(value == null ? '' : value).trim().toUpperCase();
  if (!want) return null;
  return [...document.querySelectorAll(`#body-options-list input[${attr}]`)]
    .find(el => (el.getAttribute(attr) || '').trim().toUpperCase() === want) || null;
}

// Select a radio container / radio flag (folders and categories run async
// handlers that restore-or-zero whole branches, so settle before the caller's
// next action lands inside the branch — the _xpEnsureDoor grace pattern).
async function _xpApplyDraftSelect(sel) {
  const el = _xpFindDraftInput(sel.attr, sel.value);
  if (!el) return false;
  if (el.checked) return true;                      // already the selected member
  el.click();                                       // fires the real change handler
  await _xpWaitFor(() => el.checked, 2000);
  if (sel.kind !== 'flag') await new Promise(r => setTimeout(r, 400));
  return true;
}

// Independent draft tickbox (flag, tickbox category or tickbox folder).
function _xpApplyDraftTick(tick) {
  const el = _xpFindDraftInput(tick.attr, tick.value);
  if (!el) return false;
  if (!!el.checked !== !!tick.on) el.click();
  return true;
}

// ── Orchestration ────────────────────────────────────────────────────────────
// Order: dims → door type → insulation pairs (incl. the door's pair) → mutex
// radios → tickboxes → the shared render/save/recalc tail — so the rear-door
// carry sees the final door selection before any pasted pair thickness lands.
// The tail runs even when a PUT fails mid-way (finally) so the panel, the
// localStorage stores and the template never end up rendering different states.
async function applyExcelPastePlan(plan) {
  if (frozen || _frozenReadOnly) { toast(FROZEN_LOCK_TEXT, 'warn'); return 0; }   // RT8 — options are as saved
  if (plan.tid !== (document.getElementById('trailer-select')?.value || '')) {
    toast('Body type changed since the paste — nothing applied', 'warn');
    return 0;
  }
  let applied = 0, quoteThicknesses = 0, failure = null;
  try {
    plan.dims.forEach(d => {
      const el = document.getElementById(d.field);
      if (!el) return;
      el.value = String(d.value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      applied++;
    });

    let doorOk = true;
    if (plan.door) doorOk = await _xpEnsureDoor(plan.door.group);

    // Skip the door's own pair when the door never switched — writing its
    // thickness would land on a non-quoted door's rows.
    const pairActions = plan.door && doorOk ? [...plan.pairs, plan.door] : plan.pairs;
    for (const a of pairActions) {
      await _xpSelectPairSide(a.row);
      if (a.thickness != null && (await _xpSetThickness(a.row, a.thickness))) quoteThicknesses++;
      applied++;
    }

    plan.radios.forEach(r => { _xpSelectRadio(r); applied++; });

    // Kick plates AFTER floor types so explicit Y/N wins the flat-panel
    // rice-grain auto-tick coupling; close its advisory modal if it opened.
    const ticks = [...plan.ticks].sort((x, y) =>
      (x.label.includes('KICK') ? 1 : 0) - (y.label.includes('KICK') ? 1 : 0));
    ticks.forEach(t => { _xpSetTick(t); applied++; });
    closeModal('modal-kickplate-warning');

    // v1.53 — draft-tree actions: containers/radios first (plan order is
    // outermost-ancestor first, so a door folder lands before the flags
    // inside it), then independent ticks.
    let draftMisses = 0;
    for (const sel of plan.draftSelects) {
      if (await _xpApplyDraftSelect(sel)) applied++; else draftMisses++;
    }
    plan.draftTicks.forEach(t => { if (_xpApplyDraftTick(t)) applied++; else draftMisses++; });
    // v1.53 — pasted thicknesses for formula-referenced name-only flags land
    // in draftFlagVars (metres) and reach the calc via body_variable_overrides.
    if (plan.draftVars.length) {
      plan.draftVars.forEach(v => { draftFlagVars[v.name] = v.value; applied++; });
      _saveDraftFlagState(+plan.tid);
    }
    if (draftMisses) toast(`${draftMisses} explorer option${draftMisses === 1 ? '' : 's'} had no control on the panel — check them by hand`, 'warn');
  } catch (e) {
    failure = e;
  }

  saveBodyOptSel();
  renderBodyOptions(bomData);
  refreshBomDisplay();
  scheduleCalc();
  if (failure) throw failure;
  if (quoteThicknesses) toast(`Thickness set on this quote for ${quoteThicknesses} material${quoteThicknesses === 1 ? '' : 's'}`, 'info');
  toast(`Applied ${applied} options + dims from Excel`, 'success');
  return applied;
}

// ── Modal + preview ──────────────────────────────────────────────────────────

function _xpCurrentPlan() {
  const txt = document.getElementById('excel-paste-input')?.value || '';
  return buildExcelPastePlan(parseExcelPaste(txt));
}

function _xpRenderPreview() {
  if (_xpApplying) return;   // keep Apply disabled + preview frozen mid-apply
  const box = document.getElementById('excel-paste-preview');
  const applyBtn = document.getElementById('excel-paste-apply');
  if (!box || !applyBtn) return;
  const txt = document.getElementById('excel-paste-input')?.value || '';
  // v1.53 — "no body type" means exactly that (no trailer selected). A body
  // with zero is_body_option rows can still be fully draft-configured (Manni
  // RIGIDS CB class); it gets the softer no-vocabulary note below instead.
  const noTrailer = !(document.getElementById('trailer-select')?.value);
  if (!txt.trim()) { box.innerHTML = ''; applyBtn.disabled = true; return; }

  const plan = _xpCurrentPlan();
  const noVocab = !noTrailer && !(bomData || []).some(r => r.is_body_option)
    && !plan.draftSelects.length && !plan.draftTicks.length
    && !document.querySelector('#body-options-list [data-draft-flag], #body-options-list [data-draft-cat-key], #body-options-list [data-draft-folder]');
  const line = (kind, label, detail, color) =>
    `<div data-xp-row="${kind}" data-xp-label="${escHtml(label)}" style="display:flex;justify-content:space-between;gap:12px;padding:3px 6px;font-size:11px;border-bottom:1px solid var(--border)">
       <span style="color:var(--text)">${escHtml(label)}</span>
       <span style="color:${color || 'var(--text-dim)'};text-align:right">${detail}</span>
     </div>`;

  let html = '';
  if (noTrailer) {
    html += `<div data-xp-row="warn" style="font-size:11px;color:var(--orange);padding:4px 6px">Select a body type first — nothing to match against.</div>`;
  } else if (noVocab) {
    html += `<div data-xp-row="warn" style="font-size:11px;color:var(--orange);padding:4px 6px">This body type has no body options or Explorer flags to match — dimensions still apply.</div>`;
  }
  plan.dims.forEach(d => { html += line('dim', d.label, `${d.value}`, 'var(--blue)'); });
  if (plan.door) html += line('door', 'Door type', `${escHtml(plan.door.group)} · ${escHtml(plan.door.side)}${plan.door.thickness != null ? ' ' + _xpMm(plan.door.thickness) : ''}`, 'var(--blue)');
  plan.pairs.forEach(p => { html += line('pair', `${p.group} insulation`, `${escHtml(p.side)}${p.thickness != null ? ' ' + _xpMm(p.thickness) : ' (keep current thickness)'}`, 'var(--blue)'); });
  plan.radios.forEach(r => { html += line('radio', r.label, '&#10003; selected (group radio)', '#56b08a'); });
  plan.ticks.forEach(t => { html += line('tick', t.label, t.on ? '&#10003; selected' : '&#10007; deselected', t.on ? '#56b08a' : 'var(--text-dim)'); });
  plan.draftSelects.forEach(s => {
    html += line('draftsel', s.label, s.derived ? '&#10003; selected (explorer — follows the option below)' : '&#10003; selected (explorer)', '#56b08a');
  });
  plan.draftTicks.forEach(t => {
    html += line('drafttick', t.label, t.on ? '&#10003; selected (explorer)' : '&#10007; deselected (explorer)', t.on ? '#56b08a' : 'var(--text-dim)');
  });
  plan.draftVars.forEach(v => {
    html += line('draftvar', `${v.label} thickness`, _xpMm(v.value), 'var(--blue)');
  });
  plan.errors.forEach(e => {
    html += `<div data-xp-row="error" data-xp-label="${escHtml(e.label)}" style="display:flex;align-items:center;gap:6px;padding:3px 6px;font-size:11px;border-bottom:1px solid var(--border)">
       <span style="background:#2a0d0d;border:1px solid #b03030;color:#ff6b6b;border-radius:10px;padding:1px 8px;font-weight:700;font-size:9px;letter-spacing:.5px">DATA ERROR</span>
       <span style="color:var(--text)">${escHtml(e.label)}</span><span style="color:var(--text-dim)">${escHtml(e.why)}</span>
     </div>`;
  });
  // RT6 — a row the insulation rule refuses reads in the rule's red (the wording stays "refused — <the rule>")
  plan.skipped.forEach(s => { html += line(s.refused ? 'refused' : 'skip', s.label, escHtml(s.why), s.refused ? '#D12424' : undefined); });
  if (!html) html = `<div data-xp-row="empty" style="font-size:11px;color:var(--text-dim);padding:4px 6px">Nothing recognised in the pasted text.</div>`;

  const head = `<div style="font-size:10px;color:var(--text-dim);margin-bottom:4px">Preview — nothing is applied until you click Apply.</div>`;
  box.innerHTML = head + html;
  const tname = document.querySelector('#trailer-select option:checked')?.textContent?.trim() || '';
  const tline = document.getElementById('excel-paste-trailer');
  if (tline) tline.textContent = tname ? `Body type: ${tname}` : 'No body type selected';
  applyBtn.disabled = !(plan.anything && !noTrailer);
}

function openExcelPasteModal() {
  if (frozen || _frozenReadOnly) { toast(FROZEN_LOCK_TEXT, 'warn'); return; }   // RT8 — options are as saved
  const inp = document.getElementById('excel-paste-input');
  const box = document.getElementById('excel-paste-preview');
  if (inp) inp.value = '';
  if (box) box.innerHTML = '';
  const applyBtn = document.getElementById('excel-paste-apply');
  if (applyBtn) applyBtn.disabled = true;
  const tname = document.querySelector('#trailer-select option:checked')?.textContent?.trim() || '';
  const tline = document.getElementById('excel-paste-trailer');
  if (tline) tline.textContent = tname ? `Body type: ${tname}` : 'No body type selected';
  openModal('modal-excel-paste');
  if (inp) inp.focus();
}

document.addEventListener('DOMContentLoaded', () => {
  const inp = document.getElementById('excel-paste-input');
  const applyBtn = document.getElementById('excel-paste-apply');
  if (!inp || !applyBtn) return;   // page variant without the modal
  // 'input' fires after paste, drop, and typing alike — one parse path for all.
  inp.addEventListener('input', _xpRenderPreview);
  inp.addEventListener('paste', () => setTimeout(_xpRenderPreview, 0));
  applyBtn.addEventListener('click', async () => {
    if (_xpApplying) return;
    _xpApplying = true;
    applyBtn.disabled = true;
    try {
      // Re-parse at click time — the textarea is the single source of truth
      // (guards against a body-type change while the modal sat open).
      const plan = _xpCurrentPlan();
      if (plan.anything) {
        await applyExcelPastePlan(plan);
        closeModal('modal-excel-paste');
      }
    } catch (e) {
      toast('Excel paste failed: ' + e.message, 'error');
    } finally {
      _xpApplying = false;
      _xpRenderPreview();   // re-enable Apply per current textarea content
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// v1.43 — NO REAR DOORS (side doors only) support
// ═══════════════════════════════════════════════════════════════════════════
// The option itself is per-trailer configurator DATA — a childless radio
// folder in the DOOR TYPE group (scripts/add_no_rear_doors_option.py adds it
// to the explosive bodies). Selecting it turns both door folders off and the
// existing draft machinery excludes the DRD/SRD sections + fittings. This
// section adds only the two UX affordances Michael specified (20 Jul):
//   1. taking a side-doors extra OFFERS rear-door removal (never automatic);
//   2. a body with no rear doors AND no side doors gets an amber warning
//      (warn-but-allow).
// Both are capability-keyed on the rendered option, so bodies without it
// (everything non-explosive) are completely untouched.

function _noRearDoorsControl() {
  return [...document.querySelectorAll('#body-options-list input[data-draft-folder]')]
    .find(el => (el.closest('label')?.textContent || '').toUpperCase().includes('NO REAR DOORS')) || null;
}

// Called by the optional-section handlers with the bom ids their action just
// INCLUDED. Fires the offer only when: the trailer has the option, a rear door
// is currently quoted, and one of the included rows is a side-doors item.
function _maybeOfferRearDoorRemoval(candidateIds) {
  const nrd = _noRearDoorsControl();
  if (!nrd || nrd.checked) return;
  if (!_selectedRearDoor()) return;
  const isSideDoor = (candidateIds || []).some(id => {
    const r = (bomData || []).find(x => +x.id === +id);
    return r && (r.material_name || '').toUpperCase().includes('SIDE DOOR');
  });
  if (isSideDoor) openModal('modal-side-doors');
}

function removeRearDoorsFromPrompt() {
  closeModal('modal-side-doors');
  const nrd = _noRearDoorsControl();
  if (!nrd) return;
  if (!nrd.checked) nrd.click();   // the real gesture — folder handler runs the full sync
  toast('Rear doors removed — DOOR TYPE set to NO REAR DOORS', 'success');
}

// Amber no-doors guard (warn-but-allow): shown while NO REAR DOORS is selected
// and no included line is a side-doors item. Re-evaluated after every panel
// render and every calc.
function _updateNoDoorsWarning() {
  const section = document.getElementById('body-options-section');
  if (!section) return;
  const existing = document.getElementById('no-doors-warn');
  const nrd = _noRearDoorsControl();
  const items = (typeof lastResult !== 'undefined' && lastResult && lastResult.items) || [];
  const hasSideDoors = items.some(it =>
    it && !it.excluded && (it.material || '').toUpperCase().includes('SIDE DOOR'));
  const show = !!nrd && nrd.checked && !hasSideDoors;
  if (!show) { if (existing) existing.remove(); return; }
  if (existing) return;
  const warn = document.createElement('div');
  warn.id = 'no-doors-warn';
  warn.style.cssText = 'margin:0 0 8px;font-size:10px;font-weight:700;letter-spacing:.5px;'
    + 'color:#f0a500;background:#2a1c0d;border:1px solid #b07800;border-radius:3px;padding:4px 8px';
  warn.textContent = '⚠ No doors quoted — no rear doors selected and no side-doors extra included';
  section.insertBefore(warn, document.getElementById('body-options-list'));
}

// ─── v1.44: live Preview in Excel / Word / PDF (pre-approval test artifact) ──
// The MES embed header (frontend LiveCalculator.tsx) drives this over
// postMessage: it first asks for the dialog state ({type:'mes:export-options?'}
// → reply carries the page's ratio dropdown + selected ratio + customer), then
// confirms with {type:'mes:export-preview', format, detail, ratios}. The reply
// is a POST of the LIVE result to /api/export/preview and a client-side
// download of the returned stream. READS lastResult / lastCalcPayload only —
// never mutates calculator state, never touches the approve/save path, and
// consumes no quote number. {type:'mes:excel-preview'} stays as the v1.44 F1
// alias (plain Excel, full line items, page ratio).
const _EXPORT_EXTS = { excel: 'xlsx', word: 'docx', pdf: 'pdf' };

function _previewTrailerName() {
  const tid = lastCalcPayload ? lastCalcPayload.trailer_type_id : null;
  const selOpt = document.getElementById('trailer-select')?.selectedOptions?.[0];
  return (tid != null && trailerDefaults[tid] && trailerDefaults[tid].name)
      || (selOpt ? selOpt.textContent.replace(/\s*\(inactive\)\s*$/, '').trim() : '')
      || 'Body Type';
}

function _selectedCustomerName() {
  const cust = document.getElementById('cust-select');
  return cust && cust.value ? (cust.selectedOptions[0]?.text || '').trim() : '';
}

function _exportOptionsState() {
  // Ratio list read straight from the page's #f-ratio select — the single
  // source (parity-locked against services.document_context.RATIO_OPTIONS).
  const sel = document.getElementById('f-ratio');
  const ratios = [];
  if (sel) {
    for (const o of sel.options) {
      if (o.value) ratios.push({ value: parseFloat(o.value), label: o.text });
    }
  }
  return {
    type: 'mes:export-options',
    ratios,
    selected: sel && sel.value ? parseFloat(sel.value) : null,
    customerName: _selectedCustomerName(),
    // v1.45 — pre-fill the email dialog with the chosen Attention contact.
    contactEmail: _selectedContactEmail(),
    hasResult: !(typeof lastResult === 'undefined' || !lastResult || !lastCalcPayload),
  };
}

function _selectedContactEmail() {
  const id = document.getElementById('contact-select')?.value;
  if (!id || typeof allContacts === 'undefined' || !Array.isArray(allContacts)) return '';
  const c = allContacts.find(x => String(x.id) === String(id));
  return (c && c.email) || '';
}

// v1.45 — build the same payload the download path posts, so an emailed document
// is byte-for-byte the one the user would have downloaded.
function _previewPayload(opts) {
  const tid = lastCalcPayload.trailer_type_id;
  const payload = {
    result: lastResult,
    dims: lastCalcPayload.dimensions || {},
    trailer_type_id: tid,
    trailer_name: _previewTrailerName(),
    format: _EXPORT_EXTS[opts.format] ? opts.format : 'excel',
    body_option_selections: lastCalcPayload.body_option_selections
      || ((typeof bodyOptionSelections !== 'undefined' && bodyOptionSelections) || undefined),
    // v1.51 — so the preview's spec block names the grade the preview priced.
    insulation_foam: lastCalcPayload.insulation_foam || insulationFoam,
    drd_srd: (typeof drdSrdEnabled !== 'undefined' && drdSrdEnabled) || undefined,
    bom_sort_mode: (typeof getBomSortMode === 'function' ? getBomSortMode() : 'sheet'),
    customer_name: _selectedCustomerName(),
    // End user (v1.47 lane B) — the preview has no saved record to read a snapshot
    // from, so the picked values ride the payload; approved exports read the DB
    // snapshot instead, and the two agree because both go through build_doc_ctx.
    end_user_company:      _selectedEndUser()?.company_name || undefined,
    end_user_contact_name: _selectedEndUser()?.contact_name || undefined,
  };
  if (opts.detail) payload.detail = opts.detail;
  if (Array.isArray(opts.ratios)) payload.ratios = opts.ratios;
  return payload;
}

async function emailPreview(opts) {
  // Always answers the parent with mes:export-email-result — the dialog's button
  // stays in "Sending…" until it hears back.
  const reply = (ok, error) => {
    try {
      window.parent && window.parent !== window && window.parent.postMessage(
        { type: 'mes:export-email-result', ok, error }, window.location.origin);
    } catch (_) {}
  };
  if (typeof lastResult === 'undefined' || !lastResult || !lastCalcPayload) {
    reply(false, 'Calculate first — there is nothing to send yet.');
    return;
  }
  try {
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
    const payload = _previewPayload(opts || {});
    payload.to = (opts && opts.to) || '';
    payload.note = (opts && opts.note) || '';
    const r = await fetch('/api/export/preview/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify(payload),
    });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try { msg = (await r.json()).detail || msg; } catch (_) {}
      reply(false, msg);
      toast('Email failed: ' + msg, 'error');
      return;
    }
    const d = await r.json().catch(() => ({}));
    reply(true, null);
    toast('Emailed to ' + (d.to || 'recipient'), 'success');
  } catch (e) {
    reply(false, e.message || 'The email could not be sent.');
    toast('Email failed: ' + e.message, 'error');
  }
}

async function downloadPreview(opts) {
  opts = opts || {};
  const format = _EXPORT_EXTS[opts.format] ? opts.format : 'excel';
  if (typeof lastResult === 'undefined' || !lastResult || !lastCalcPayload) {
    toast('Calculate first', 'error');
    return;
  }
  const tid = lastCalcPayload.trailer_type_id;
  const tname = _previewTrailerName();
  try {
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
    const payload = {
      result: lastResult,
      dims: lastCalcPayload.dimensions || {},
      trailer_type_id: tid,
      trailer_name: tname,
      format,
      // Spec block + on-screen ordering (Michael 4 Aug) — all read-only state:
      // the selections that produced lastResult, the door radio state, and the
      // BOM sort mode so the sheet lists items exactly as the page shows them.
      body_option_selections: lastCalcPayload.body_option_selections
        || ((typeof bodyOptionSelections !== 'undefined' && bodyOptionSelections) || undefined),
      drd_srd: (typeof drdSrdEnabled !== 'undefined' && drdSrdEnabled) || undefined,
      bom_sort_mode: (typeof getBomSortMode === 'function' ? getBomSortMode() : 'sheet'),
      // R2.2 — the client line mirrors the page's customer picker live.
      customer_name: _selectedCustomerName(),
      // …and the end-user lines mirror the End user picker (v1.47 lane B).
      end_user_company:      _selectedEndUser()?.company_name || undefined,
      end_user_contact_name: _selectedEndUser()?.contact_name || undefined,
    };
    if (opts.detail) payload.detail = opts.detail;
    if (Array.isArray(opts.ratios)) payload.ratios = opts.ratios;
    const r = await fetch('/api/export/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify(payload),
    });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try { msg = (await r.json()).detail || msg; } catch (_) {}
      toast('Preview failed: ' + msg, 'error');
      return;
    }
    const blob = await r.blob();
    const d = new Date();
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Testing - ${tname} - ${dateStr}.${_EXPORT_EXTS[format]}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('Preview downloaded', 'success');
  } catch (e) {
    toast('Preview failed: ' + e.message, 'error');
  }
}

window.addEventListener('message', (e) => {
  if (e.origin !== window.location.origin) return;
  const t = e.data && e.data.type;
  if (t === 'mes:excel-preview') downloadPreview({ format: 'excel' });      // v1.44 F1 alias
  else if (t === 'mes:export-preview') downloadPreview(e.data);
  else if (t === 'mes:export-email') emailPreview(e.data);                 // v1.45
  else if (t === 'mes:export-options?' && e.source) {
    e.source.postMessage(_exportOptionsState(), window.location.origin);
  }
});

// v1.44 R6 — keep the topbar banner's "({length} m)" live while typing.
document.getElementById('f-length')?.addEventListener('input', () => {
  const el = document.getElementById('topbar-title');
  if (el && el.dataset.bodyName) updateTopbarTitle(el.dataset.bodyName);
});

// ═══════════════════════════════════════════════════════════════════════════
// v1.47 Lane C — FREE-HAND LINES + THE "REPAIRS" COSTING MODE
//
// ONE mechanism, two features (Nadie, 17 Aug):
//   1. OPTIONAL EXTRAS — type an extra that isn't in the list, on any body.
//   2. REPAIRS — quote repair work that has no body behind it at all.
//
// A free-hand line is description · qty · unit · unit price · notes and costs
// exactly like a BOM line: the server turns it into a synthetic bom_item, so the
// category total, the materials cost and every margin/ratio/discount figure come
// out of the SAME functions the body path uses. Nothing here reimplements a
// formula, and nothing here is ever written to the materials master.
// ═══════════════════════════════════════════════════════════════════════════

let freeHandLines = [];      // OPTIONAL EXTRAS free-hand lines (body costings)
let repairMode    = false;   // REPAIRS surface active (no body behind the costing)
let repairLines   = [];      // stock + free-hand lines on the repair surface
let _fhEditKey    = null;    // key being edited, or null when adding
let _fhTarget     = null;    // {sectionId, sectionName} for extras; null for repair
let _fhSeq        = 0;
let _stockCache   = null;    // GET /api/materials, fetched once per page

function _fhKey() { return 'fh' + (++_fhSeq) + '-' + Math.random().toString(36).slice(2, 7); }

// SA money style: "450,50" and "1 234,50" both mean what a SA typist means.
// Mirrors the server's tolerance in services/free_hand.py, so what is accepted
// on screen is exactly what is accepted on save.
function _fhNum(raw) {
  let s = String(raw == null ? '' : raw).trim().replace(/\s/g, '');
  if (!s) return NaN;
  if (s.indexOf(',') >= 0 && s.indexOf('.') < 0) s = s.replace(/,/g, '.');
  else s = s.replace(/,/g, '');
  const v = parseFloat(s);
  return (isFinite(v) && v >= 0) ? v : NaN;
}

// Focus the dialog's first field SYNCHRONOUSLY. This used to be a
// setTimeout(..., 30), which raced anything typing into the dialog in that
// window — a fill landing mid-timeout lost its value, which showed up as an
// intermittently blank line total and a "Unit price must be a number" refusal
// on a field the user had just filled (caught by repeated §3.4 journey runs).
function _fhFocus(id) {
  const el = document.getElementById(id);
  if (el) el.focus();
}

function _fhLines() { return repairMode ? repairLines : freeHandLines; }
function _fhFind(key) { return _fhLines().find(function (l) { return l.key === key; }) || null; }

// ── Entry dialog ───────────────────────────────────────────────────────────

function openFreeHandLine(sectionId, sectionName) {
  _fhTarget  = { sectionId: sectionId != null ? +sectionId : null,
                 sectionName: sectionName || 'OPTIONAL EXTRAS' };
  _fhEditKey = null;
  _fhFillDialog(null);
  // v1.47 (Michael, 18 Aug) — the old note here told the user to go and tick the
  // section heading first, because a line in a switched-off section did not
  // count. Adding a line now switches the section on for that line alone, so
  // the instruction is gone along with the problem.
  const note = 'Adds a manual line to ' + _fhTarget.sectionName
             + '. It is included in this costing on its own — the other items in '
             + 'the section are not touched — and nothing is added to the material list.';
  document.getElementById('fh-target-note').textContent = note;
  document.getElementById('fh-modal-title').textContent = '+ Free-hand line';
  document.getElementById('fh-save-btn').textContent = 'Add line';
  openModal('modal-free-hand');
  _fhFocus('fh-description');
}

function openRepairFreeHandLine() {
  if (_linesLocked('added to')) return;
  _fhTarget  = null;
  _fhEditKey = null;
  _fhFillDialog(null);
  document.getElementById('fh-target-note').textContent =
    'Adds a manual line to this repair. Saved on the quote only — nothing is added to the material list.';
  document.getElementById('fh-modal-title').textContent = '+ Free-hand line';
  document.getElementById('fh-save-btn').textContent = 'Add line';
  openModal('modal-free-hand');
  _fhFocus('fh-description');
}

// v1.49 (Michael, 19 Aug): once a costing is SAVED its lines are locked here.
// Editing, removing, adding or ticking a line after the save would change the
// screen but not the record, and the user is about to be sent to the costings
// board anyway. Duplicate is the way to a new, editable costing from it.
//
// justSavedHere, NOT lastRecordId: opening a saved repair for EDIT sets
// lastRecordId too, and locking THAT screen made Edit do nothing at all.
function _linesLocked(action) {
  if (!justSavedHere) return false;
  toast('This costing is saved - its lines cannot be ' + (action || 'changed') + '. Use Duplicate to make a new costing from it.', 'warn');
  return true;
}

function editFreeHandLine(key) {
  if (_linesLocked('edited')) return;
  const line = _fhFind(key);
  if (!line) return;
  _fhEditKey = key;
  _fhTarget  = line.bom_section_id != null
    ? { sectionId: line.bom_section_id, sectionName: line.category || '' } : null;
  _fhFillDialog(line);
  const stock = line.kind === 'stock';
  document.getElementById('fh-target-note').textContent = stock
    ? 'Stock-list item — the description, unit and price come from the material list. '
      + 'Change the quantity or notes here.'
    : 'Editing a manual line on this costing.';
  document.getElementById('fh-modal-title').textContent = stock ? 'Edit stock line' : 'Edit free-hand line';
  document.getElementById('fh-save-btn').textContent = 'Save line';
  // A stock line's identity and price belong to the catalogue, not to the user.
  ['fh-description', 'fh-unit', 'fh-unit-price'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.disabled = stock;
  });
  openModal('modal-free-hand');
  _fhFocus('fh-qty');
}

function _fhFillDialog(line) {
  const set = function (id, v) {
    const el = document.getElementById(id);
    if (el) { el.value = v; el.disabled = false; }
  };
  set('fh-description', line ? line.description : '');
  set('fh-qty',         line ? line.qty : '');
  set('fh-unit',        line ? (line.unit || '') : '');
  set('fh-unit-price',  line ? line.unit_price : '');
  set('fh-notes',       line ? (line.notes || '') : '');
  const err = document.getElementById('fh-error');
  if (err) { err.style.display = 'none'; err.textContent = ''; }
  _fhUpdateLineTotal();
}

function _fhUpdateLineTotal() {
  const el = document.getElementById('fh-line-total');
  if (!el) return;
  const qEl = document.getElementById('fh-qty');
  const pEl = document.getElementById('fh-unit-price');
  const q = _fhNum(qEl ? qEl.value : '');
  const p = _fhNum(pEl ? pEl.value : '');
  el.textContent = (isNaN(q) || isNaN(p)) ? '' : 'Line total  ' + fmt(q * p);
}

function submitFreeHandLine() {
  const err  = document.getElementById('fh-error');
  const fail = function (msg) { if (err) { err.textContent = msg; err.style.display = ''; } };
  const existing = _fhEditKey ? _fhFind(_fhEditKey) : null;
  const isStock  = !!(existing && existing.kind === 'stock');

  const description = String(document.getElementById('fh-description').value || '').trim();
  const unit        = String(document.getElementById('fh-unit').value || '').trim() || 'each';
  const notes       = String(document.getElementById('fh-notes').value || '').trim();
  const qty         = _fhNum(document.getElementById('fh-qty').value);
  const unitPrice   = _fhNum(document.getElementById('fh-unit-price').value);

  // v1.49 (rule 3): each refusal names its field AND focuses it. The error box
  // now sits at the top of the form; focusing the offending input is what stops
  // a blank quantity being read as a problem with the Notes box beneath it.
  const failAt = function (msg, id) { fail(msg); const el = document.getElementById(id); if (el) el.focus(); };
  if (!isStock && !description) return failAt('Description is required.', 'fh-description');
  if (isNaN(qty))               return failAt('Quantity is required - enter a number of 0 or more.', 'fh-qty');
  if (isNaN(unitPrice))         return failAt('Unit price is required - enter a number of 0 or more.', 'fh-unit-price');

  if (existing) {
    existing.qty   = qty;
    existing.notes = notes || null;
    if (!isStock) {
      existing.description = description;
      existing.unit        = unit;
      existing.unit_price  = unitPrice;
    }
  } else {
    _fhLines().push({
      kind: 'free_hand',
      key:  _fhKey(),
      description: description,
      qty: qty,
      unit: unit,
      unit_price: unitPrice,
      notes: notes || null,
      material_id: null,
      bom_section_id: _fhTarget ? _fhTarget.sectionId : null,
      category: _fhTarget ? _fhTarget.sectionName : null,
      excluded: false,
    });
  }
  closeModal('modal-free-hand');
  // A line the user just typed is INCLUDED: they entered a description and a
  // price in order to cost it. If its section was switched off, this turns the
  // section on for this line alone (every other row seeded excluded), so the
  // total moves by exactly the line that was added — which is the whole point
  // of the free-hand feature and what Michael's report asked for.
  const _added = _fhEditKey ? _fhFind(_fhEditKey) : _fhLines()[_fhLines().length - 1];
  if (_added && !_added.excluded) _fhEnableSectionForLine(_added);
  _fhEditKey = null;
  _fhAfterChange();
}

function removeFreeHandLine(key) {
  if (_linesLocked('removed')) return;
  const lines = _fhLines();
  const i = lines.findIndex(function (l) { return l.key === key; });
  if (i < 0) return;
  lines.splice(i, 1);
  _fhAfterChange();
}

// Include / exclude, matching the tick semantics of the section the line sits in:
// checked = EXCLUDED (the calculator's red-checkbox convention).
function toggleFreeHandLine(key, excluded) {
  if (_linesLocked('ticked')) { renderRepairSurface(); return; }
  const line = _fhFind(key);
  if (!line) return;
  line.excluded = !!excluded;
  if (!excluded) _fhEnableSectionForLine(line);
  _fhAfterChange();
}

// Set the excluded flag on every free-hand line in one section — the free-hand
// counterpart of OptionalSections.bulkRows, which only knows about bom_ids.
function _fhSetSectionSelection(sectionId, excluded) {
  if (sectionId == null) return;
  const sid = +sectionId;
  freeHandLines.forEach(function (l) {
    if (+l.bom_section_id === sid) l.excluded = !!excluded;
  });
}

// Including a free-hand line in a switched-OFF optional section switches that
// section on for this line ALONE: every BOM row in it is seeded as excluded
// first, so the total moves by the free-hand line and nothing else. This is the
// same seeding OptionalSections.toggleRow already does when a BOM row is ticked
// inside a disabled section — a free-hand line has no bom_id, so it needs its
// own copy of that step rather than being able to reuse it.
//
// A section that is ALREADY on is left completely alone: the user's existing
// row selections must survive adding a line.
function _fhEnableSectionForLine(line) {
  if (!line || line.bom_section_id == null) return;
  const tidEl = document.getElementById('trailer-select');
  const tid = tidEl ? +tidEl.value : NaN;
  if (!window.OptionalSections || !isFinite(tid)) return;
  const sid = +line.bom_section_id;
  const enabled = window.OptionalSections.loadEnabled(tid);
  if (enabled.has(sid)) return;                     // already on — change nothing
  const ids = ((lastResult && lastResult.items) || [])
    .filter(function (it) { return +it.bom_section_id === sid && it.bom_id != null; })
    .map(function (it) { return +it.bom_id; });
  const excl = window.OptionalSections.loadRowExcl(tid, 'c1');
  ids.forEach(function (id) { excl.add(id); });
  enabled.add(sid);
  window.OptionalSections.saveEnabled(tid, enabled);
  window.OptionalSections.saveRowExcl(tid, 'c1', excl);
}

// Any line change re-costs through the normal path, so the total, the summary
// panel and the exports all move together.
function _fhAfterChange() {
  if (repairMode) { renderRepairSurface(); runRepairCalc(); }
  else            { runCalc(); }
}

// ── Stock-list picker (REPAIRS surface) ────────────────────────────────────

async function openStockPicker() {
  openModal('modal-stock-pick');
  const search = document.getElementById('stock-search');
  if (search) { search.value = ''; setTimeout(function () { search.focus(); }, 30); }
  if (_stockCache === null) {
    try {
      _stockCache = await api('GET', '/api/materials');
    } catch (e) {
      _stockCache = null;
      document.getElementById('stock-list').innerHTML =
        '<div style="padding:16px;text-align:center;color:var(--red);font-size:12px">'
        + 'Could not load the material list: ' + escHtml(e.message) + '</div>';
      return;
    }
  }
  renderStockPicker();
}

function renderStockPicker() {
  const wrap = document.getElementById('stock-list');
  const cnt  = document.getElementById('stock-count');
  if (!wrap || !_stockCache) return;
  const sEl = document.getElementById('stock-search');
  const q = String(sEl ? sEl.value : '').trim().toLowerCase();
  const rows = q
    ? _stockCache.filter(function (m) {
        return (m.name || '').toLowerCase().indexOf(q) >= 0
            || (m.category || '').toLowerCase().indexOf(q) >= 0
            || (m.material_code || '').toLowerCase().indexOf(q) >= 0;
      })
    : _stockCache;
  const shown = rows.slice(0, 300);
  if (!shown.length) {
    wrap.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-dim);font-size:12px">'
                   + 'Nothing matches that search</div>';
    cnt.textContent = '';
    return;
  }
  wrap.innerHTML = shown.map(function (m) {
    return '<div onclick="pickStockItem(' + m.id + ')" title="Add to the repair"'
      + ' style="display:flex;gap:8px;align-items:baseline;padding:6px 9px;cursor:pointer;'
      + 'border-bottom:1px solid rgba(48,54,61,.5)"'
      + ' onmouseover="this.style.background=\'var(--bg-raise)\'"'
      + ' onmouseout="this.style.background=\'\'">'
      + '<span style="flex:1;font-size:12px;color:var(--text-head)">' + escHtml(m.name || '') + '</span>'
      + '<span style="font-size:10px;color:var(--text-dim);font-family:var(--font-mono)">' + escHtml(m.category || '') + '</span>'
      + '<span style="font-size:11px;color:var(--text-dim);font-family:var(--font-mono)">' + escHtml(m.unit || '') + '</span>'
      + '<span style="font-size:12px;font-family:var(--font-mono);color:var(--blue-hi);min-width:84px;text-align:right">' + fmt(m.price || 0) + '</span>'
      + '</div>';
  }).join('');
  cnt.textContent = shown.length < rows.length
    ? 'Showing ' + shown.length + ' of ' + rows.length + ' — narrow the search to see the rest'
    : rows.length + (rows.length === 1 ? ' item' : ' items');
}

// A stock line records the material_id and the price SHOWN. The server
// re-resolves the catalogue price at calculate time, so a repair can never be
// priced off a value the browser made up.
function pickStockItem(materialId) {
  const m = (_stockCache || []).find(function (x) { return +x.id === +materialId; });
  if (!m) return;
  repairLines.push({
    kind: 'stock',
    key:  _fhKey(),
    description: m.name || '',
    qty: 1,
    unit: m.unit || 'each',
    unit_price: +(m.price || 0),
    notes: null,
    material_id: +m.id,
    bom_section_id: null,
    category: null,
    excluded: false,
  });
  closeModal('modal-stock-pick');
  _fhAfterChange();
}

// ── REPAIRS mode ──────────────────────────────────────────────────────────

// v1.50 (Lezette, 22 Aug) — the R-series document number, visible on the repair
// surface. The server issues it on save (immutable after — D6); before that the
// panel says so plainly rather than showing blank. Also covers editing a
// pre-R-series repair, whose number is issued on its next save.
function _setRepairDocNumber(no) {
  const el = document.getElementById('repair-doc-number');
  if (!el) return;
  if (no) {
    el.textContent = no;
  } else {
    el.innerHTML = '<span style="color:var(--text-dim);font-weight:400;font-size:12px">'
                 + '— issued when the repair is saved —</span>';
  }
}

function enterRepairMode() {
  repairMode = true;
  // A repair has no geometry, no body options, no insulation and no chassis —
  // hide every input that would be meaningless rather than leaving dead fields
  // on screen for Nadie to wonder about.
  _repairToggleBodyInputs(false);
  updateTopbarTitle('REPAIRS');
  const cnt = document.getElementById('bom-count');
  if (cnt) cnt.textContent = '';
  bomData = [];
  lastRecordId = null;
  _resetSavedOnce();   // v1.49 rule 2 - a fresh costing may be saved
  lastResult = null;
  priceOverrides = {};
  qtyOverrides = {};   // RT13 — a repair has no BOM lines
  discountKind = null; discountInput = 0;
  _setRepairDocNumber(null);   // a fresh repair has no document number yet
  renderRepairSurface();
  // D8 — "Your Contact" defaults to the signed-in user. Only the NAME: the User
  // model has no phone column (§3.0), so the telephone is typed per quote.
  // v1.52 — or to the user this costing is being captured FOR, when one is picked.
  const _contactEl = document.getElementById('f-repair-contact');
  if (_contactEl && !_contactEl.value) {
    _contactEl.value = _defaultRepairContactName();
  }
  document.getElementById('summary-area').innerHTML =
    '<div style="color:var(--text-dim);font-size:13px;padding:20px 0;text-align:center">'
    + 'Add repair lines to see the price summary</div>';
  document.getElementById('grand-total').textContent = '—';
  _setDisabled('approve-btn', true);
  _setRepairVehicleInputs(null);   // v1.50 P3 — a fresh repair has no vehicle yet
  onRepairMetaInput();
}

function exitRepairMode() {
  if (!repairMode) return;
  repairMode  = false;
  repairLines = [];
  _setRepairVehicleInputs(null);   // v1.50 P3
  _repairToggleBodyInputs(true);
}

function _repairToggleBodyInputs(showBody) {
  const show = function (id, on) {
    const el = document.getElementById(id);
    if (el) el.style.display = on ? '' : 'none';
  };
  show('dims-wrap',        showBody);
  show('repair-meta-wrap', !showBody);
  show('cfg-tab-chassis',  showBody);
  // (#140 removed updateGeo, the #geo-summary footer strip and the COST SUMMARY
  // area tiles outright, so there is no geometry left to hide for a repair.)
  if (!showBody) {
    const vref = document.getElementById('vref-picker-wrap');
    if (vref) vref.style.display = 'none';
    const bos = document.getElementById('body-options-section');
    if (bos) bos.style.display = 'none';
    // Validated references are a body-CONFIGURATION feature. A repair has no
    // configuration, so the mark button stays off and the drift check never
    // runs (POST /api/validated-references/match requires a trailer_type_id,
    // and the mark path 409s on a trailer-less costing by design).
    _setDisabled('vref-mark-btn', true);
    const banner = document.getElementById('vref-banner');
    if (banner) banner.innerHTML = '';
    switchCfgTab('body');
  }
}

function onRepairMetaInput() {
  if (!repairMode) return;
  // Filling in the type is what unlocks Approve on an already-priced repair.
  if (lastResult && lastResult.is_repair) {
    _setDisabled('approve-btn', !_repairMetaValid());
  }
  const typeEl = document.getElementById('f-repair-type');
  const type = String(typeEl ? typeEl.value : '').trim();
  const err  = document.getElementById('err-repair-type');
  if (err) err.style.display = type ? 'none' : 'block';
  const echo = document.getElementById('repair-type-echo');
  if (echo) {
    echo.innerHTML = type
      ? escHtml(type)
      : '<span style="color:var(--text-dim)">— type of repair required —</span>';
  }
}

function _repairMetaValid() {
  const el = document.getElementById('f-repair-type');
  return !!String(el ? el.value : '').trim();
}

async function runRepairCalc() {
  if (!repairMode) return;
  const included = repairLines.filter(function (l) { return !l.excluded; });
  // v1.47 (Michael, 18 Aug) — price as soon as there is a LINE. The type of
  // repair used to gate this too, so adding a line left MATERIALS / MARGIN /
  // RATIO / TOTAL on R0,00 and the summary on its empty-state text until the
  // type happened to be typed: the surface looked broken. The type gates the
  // SAVE (below, and server-side in api_approve), not the price.
  //
  // ⚠ The gate is on the number of LINES, not on how many are ticked IN.
  // Returning early when nothing is included left the previous totals frozen on
  // screen: ticking a repair's only line off struck the line through but the
  // rail and the summary carried on showing what it used to cost (Michael,
  // 18 Aug — second report). Excluded lines are still sent; the server prices
  // them at zero, which is the honest answer and the one the user expects.
  if (!repairLines.length) {
    _setDisabled('approve-btn', true);
    _repairClearTotals();
    return;
  }
  if (_calcSuspended) return;   // RT8 — a saved repair is being opened: it shows its saved copy
  // RT8 — the payload builder is shared with the re-price preview (_buildRepairPayload); a frozen repair tells the
  // server which record's saved stock prices to use; a re-priced one which record it came from.
  lastCalcPayload = _buildRepairPayload();
  if (frozen && frozen.repair) lastCalcPayload.frozen_record_id = frozen.recordId;
  if (repricedFrom) lastCalcPayload.repriced_from_record_id = repricedFrom.recordId;
  const gen = ++_calcGen;   // RT8 (E3) — a stale response never renders
  const status = document.getElementById('calc-status');
  _setDisabled('approve-btn', true);
  status.innerHTML = '<span class="spinner spinner-sm"></span> Calculating…';
  try {
    const result = await api('POST', '/api/calculate', lastCalcPayload);
    if (gen !== _calcGen) return;
    lastResult = result;
    lastResultPayload = lastCalcPayload;
    renderSummary(result);
    renderRepairSurface();
    // Priced, but only SAVEABLE once the repair has a type AND something is
    // actually ticked in — an all-excluded repair totals zero and is not a
    // quote. The inline "Type of repair is required" error says why for the
    // first case.
    _setDisabled('approve-btn', !(_repairMetaValid() && included.length));
    status.textContent = '';
  } catch (e) {
    if (gen !== _calcGen) return;
    status.textContent = '';
    // Log as well as toast: a render error inside the success path would
    // otherwise be swallowed here and read as "the calc silently did nothing".
    console.error('repair calculate failed', e);
    toast('Calculation failed: ' + (e && e.message ? e.message : e), 'error');
  }
}

// ── v1.51 — the repair quotation's print modes ────────────────────────────
// One definition for every surface that offers the download. The chooser is
// the whole feature: through v1.50 the document always printed the full costing
// breakdown, which is not the document Lezette sends a customer.
const REPAIR_QUOTE_MODES = [
  { value: 'summary',   label: 'Summary',
    note: 'One line per repair section. No item detail.' },
  { value: 'breakdown', label: 'Breakdown  (recommended)',
    note: 'Every line described, no prices per line. Matches the old system.' },
  { value: 'itemized',  label: 'Itemized',
    note: 'Quantity, unit price and line total on every line.' },
];

// Ask, then open. `lastMode` highlights whatever this quote was last downloaded
// as, so a re-download is one click and reproduces the same document.
async function chooseRepairQuoteMode(lastMode) {
  return await chooseModal(
    'How much of the costing should the customer see?',
    REPAIR_QUOTE_MODES,
    { title: 'Repair quotation', selected: lastMode || 'breakdown' });
}

// Download the customer-facing quotation for the SAVED repair.
async function downloadRepairQuote() {
  if (!lastRecordId) {
    toast('Save the repair first — its document number is issued on save', 'warn');
    return;
  }
  const mode = await chooseRepairQuoteMode(_lastRepairQuoteMode);
  if (!mode) return;                       // backed out of the dialog
  _lastRepairQuoteMode = mode;
  window.open(`/api/calculations/${lastRecordId}/repair-quote.pdf?mode=${encodeURIComponent(mode)}`,
              '_blank');
}

// The mode this costing was last downloaded in. Seeded from the server when a
// saved repair is reopened, so the highlighted option is the document that was
// actually sent rather than the default.
let _lastRepairQuoteMode = null;

// The quotation-document header fields (D8). Read straight off the surface;
// every one is optional, so a repair still prices and saves without them and
// they simply print blank on the document.
function _repairDocFields() {
  const v = function (id) {
    const el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  };
  return {
    vehicle_registration: v('f-repair-vehicle') || null,
    // v1.51 — free text; the server stores null when it matches the default so
    // an untouched quote's input_state is byte-identical to before.
    vehicle_reference_label: v('f-repair-vehicle-label') || null,
    delivery_address:     v('f-repair-delivery') || null,
    icb_contact_name:     v('f-repair-contact') || null,
    icb_contact_phone:    v('f-repair-contact-tel') || null,
    payment_terms:        v('f-repair-terms') || 'COD',
  };
}

// The ratio currently selected, in the shape /api/calculate expects.
function _repairRatio() {
  const el = document.getElementById('f-ratio');
  const raw = parseFloat(el ? el.value : '');
  if (isNaN(raw) || raw <= 0) return { value: null, label: null };
  return { value: raw, label: (el.selectedOptions && el.selectedOptions[0]
                               ? el.selectedOptions[0].text : null) || null };
}

// Put the rail and the summary back to their empty state. Used when the last
// line is REMOVED — with no lines at all there is nothing to ask the server
// about, and leaving the previous figures on screen is the very bug this
// function exists to prevent.
function _repairClearTotals() {
  lastResult = null;
  renderRepairSurface();
  const area = document.getElementById('summary-area');
  if (area) {
    area.innerHTML = '<div style="color:var(--text-dim);font-size:13px;padding:20px 0;'
                   + 'text-align:center">Add repair lines to see the price summary</div>';
  }
  const gt = document.getElementById('grand-total');
  if (gt) gt.textContent = '—';
}

// The wire shape the server validates. A stock line sends only what the server
// cannot resolve for itself (material_id, qty, notes) — never a price.
// v1.50 P3: origin (the body-category / template chip) rides both kinds; a
// free-hand line also carries material_id as provenance METADATA (a body-
// category pull), which save-as-template uses to re-price the line live.
function _fhWireLine(l) {
  if (l.kind === 'stock') {
    return { kind: 'stock', key: l.key, material_id: l.material_id,
             qty: l.qty, notes: l.notes, origin: l.origin || null,
             excluded: l.excluded };
  }
  return { kind: 'free_hand', key: l.key, description: l.description, qty: l.qty,
           unit: l.unit, unit_price: l.unit_price, notes: l.notes,
           material_id: l.material_id || null,
           bom_section_id: l.bom_section_id, category: l.category,
           origin: l.origin || null,
           excluded: l.excluded };
}

// ── The repair surface (rendered into the BOM panel) ───────────────────────
// Per Michael's mockup: a header rail MATERIALS → + MARGIN % → ÷ RATIO = TOTAL
// → − DISCOUNT = NET above a REPAIR LINES table. Every figure on the rail is
// READ from the server's result — produced by the same margin/ratio/discount
// functions a body costing uses, never recomputed here.
function renderRepairSurface() {
  const area = document.getElementById('bom-area');
  if (!area || !repairMode) return;
  const r = (lastResult && lastResult.is_repair) ? lastResult : null;
  const money = function (v) { return hasFullCostAccess ? fmt(v || 0) : '••••'; };

  const railCell = function (label, value, opts) {
    opts = opts || {};
    return '<div style="flex:1;min-width:96px;padding:6px 9px;border-radius:6px;'
      + 'background:' + (opts.strong ? 'rgba(88,166,255,.10)' : 'var(--bg-panel)') + ';'
      + 'border:1px solid ' + (opts.strong ? 'var(--blue)' : 'var(--border)') + '">'
      + '<div style="font-size:9px;letter-spacing:1px;text-transform:uppercase;color:var(--text-dim)">'
      + escHtml(label) + '</div>'
      + '<div style="font-family:var(--font-mono);font-size:' + (opts.strong ? '14' : '12') + 'px;'
      + 'font-weight:' + (opts.strong ? 700 : 600) + ';'
      + 'color:' + (opts.color || 'var(--text-head)') + ';white-space:nowrap">' + value + '</div>'
      + '</div>';
  };

  let rail = '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:stretch;margin-bottom:10px">';
  rail += railCell('Materials',
    money(r ? (r.materials_total != null ? r.materials_total : r.grand_total) : 0));
  rail += railCell('+ Margin ' + (r && r.profit_margin ? r.profit_margin + '%' : ''),
    money(r ? r.profit_amount : 0));
  rail += railCell('÷ Ratio ' + (r && r.ratio_label ? r.ratio_label : ''),
    money(r ? r.ratio_amount : 0));
  rail += railCell('= Total',
    money(r ? (r.selling_price != null ? r.selling_price : r.grand_total) : 0), { strong: true });
  if (r && r.discount_amount) {
    rail += railCell('− Discount', money(r.discount_amount), { color: 'var(--red,#e35d6a)' });
    rail += railCell('= Net', money(r.net_total), { strong: true });
  }
  rail += '</div>';

  const byKey = {};
  if (r) (r.items || []).forEach(function (it) {
    if (it.free_hand_key) byKey[it.free_hand_key] = it;
  });

  const rows = repairLines.map(function (l) {
    const it   = byKey[l.key];
    const out  = l.excluded;
    const dim  = out ? 'text-decoration:line-through;opacity:.5;' : '';
    // v1.50 P3 — a pulled line wears its ORIGIN (the body category or template
    // it came from); the origin replaces the "manual" chip on a free-hand line
    // (it says more), while a stock line keeps its "stock" chip alongside.
    const chip = (l.origin ? _fhOriginChip(l.origin) : '')
      + (l.kind === 'stock'
        ? '<span title="From the material list — priced at the list price"'
          + ' style="display:inline-block;margin-left:6px;font-size:9px;background:rgba(88,166,255,.16);'
          + 'color:var(--blue-hi);border-radius:3px;padding:1px 5px;letter-spacing:.3px;text-decoration:none">stock</span>'
        : (l.origin ? '' : _fhManualChip()));
    return '<tr style="border-bottom:1px solid rgba(48,54,61,.4);' + dim + '">'
      + '<td style="padding:5px 8px">'
      + '<div style="font-size:12px">'
      + '<input type="checkbox" ' + (out ? 'checked' : '')
      + ' onchange="toggleFreeHandLine(\'' + l.key + '\', this.checked)"'
      + ' title="' + (out ? 'Untick to include this line' : 'Tick to exclude this line') + '"'
      + ' style="cursor:pointer;width:13px;height:13px;vertical-align:middle;margin-right:6px;accent-color:var(--red,#e35d6a)">'
      + escHtml(l.description) + chip + '</div>'
      + (l.notes ? '<div style="font-size:10px;color:var(--text-dim);margin-top:1px">' + escHtml(l.notes) + '</div>' : '')
      + '</td>'
      + '<td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);color:var(--text-dim);white-space:nowrap">'
      + fmtNum(l.qty, 2) + ' ' + escHtml(l.unit || '') + '</td>'
      + '<td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);white-space:nowrap">'
      + money(l.unit_price) + '</td>'
      + '<td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);font-weight:600;white-space:nowrap">'
      + (out ? '<span style="color:var(--text-dim)">—</span>'
             : money(it ? it.line_cost : l.qty * l.unit_price)) + '</td>'
      + '<td style="padding:5px 4px;white-space:nowrap;text-align:right">'
      + (justSavedHere ? '' :       // v1.49 - saved: no edit / remove (NOT in Edit)
          '<button type="button" onclick="editFreeHandLine(\'' + l.key + '\')" title="Edit this line"'
      + ' style="background:none;border:none;cursor:pointer;color:var(--text-dim);font-size:12px;padding:1px 4px">✎</button>'
      + '<button type="button" onclick="removeFreeHandLine(\'' + l.key + '\')" title="Remove this line"'
      + ' style="background:none;border:none;cursor:pointer;color:var(--red,#e35d6a);font-size:12px;padding:1px 4px">✕</button>')
      + '</td></tr>';
  }).join('');

  const typeEl = document.getElementById('f-repair-type');
  const typeTxt = String(typeEl ? typeEl.value : '').trim();
  const hdrCell = function (label, extra) {
    return '<th style="text-align:' + (extra || 'right') + ';padding:4px 8px;font-size:10px;'
      + 'letter-spacing:1px;text-transform:uppercase;color:var(--text-dim)">' + label + '</th>';
  };
  area.innerHTML =
      '<div style="display:flex;align-items:baseline;gap:8px;margin-bottom:8px">'
    + '<span style="font-family:var(--font-mono);font-size:11px;letter-spacing:1px;'
    + 'text-transform:uppercase;color:var(--red,#e35d6a);font-weight:700">Repair quote</span>'
    + '<span id="repair-type-echo" style="font-size:12px;color:var(--text-head)">'
    + (typeTxt ? escHtml(typeTxt)
               : '<span style="color:var(--text-dim)">— type of repair required —</span>')
    + '</span></div>'
    + rail
    + '<div style="display:flex;gap:6px;margin-bottom:8px;align-items:center">'
    + '<button type="button" class="btn btn-outline btn-sm" id="repair-add-stock"'
    + ' onclick="openStockPicker()">+ From stock list</button>'
    + '<button type="button" class="btn btn-outline btn-sm" id="repair-add-freehand"'
    + ' onclick="openRepairFreeHandLine()">+ Free-hand line</button>'
    // v1.50 P3 — the source dropdown: body categories + templates. One control
    // (ratified), items enabled/dimmed at open time; a dimmed item still
    // explains itself on click — never a silent no-op.
    + '<div style="position:relative;display:inline-block">'
    + '<button type="button" class="btn btn-outline btn-sm" id="repair-add-source"'
    + ' onclick="toggleRepairSourceMenu(event)">+ From body category ▾</button>'
    + '<div id="repair-source-menu" style="display:none;position:absolute;left:0;top:100%;'
    + 'margin-top:3px;z-index:60;min-width:230px;background:var(--bg-panel);'
    + 'border:1px solid var(--border);border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.35);'
    + 'padding:4px" onclick="event.stopPropagation()"></div>'
    + '</div>'
    // v1.47 Lane D — the customer-facing quotation on the ICB letterhead. Only
    // offered once the repair is SAVED: the document carries a document number
    // from its own R-series, and that is issued at save time.
    + (lastRecordId
        ? '<button type="button" class="btn btn-outline btn-sm" id="repair-quote-doc"'
          + ' style="margin-left:auto" onclick="downloadRepairQuote()"'
          + ' title="The customer-facing quotation on the ICB letterhead">'
          + '↓ Repair quotation (PDF)</button>'
        : '<span style="margin-left:auto;font-size:11px;color:var(--text-dim)">'
          + 'Save the repair to get its quotation document</span>')
    + '</div>'
    + '<table class="calc-table" style="width:100%;border-collapse:collapse"><thead>'
    + '<tr style="border-bottom:1px solid var(--border)">'
    + hdrCell('Repair lines', 'left') + hdrCell('Qty') + hdrCell('Unit price') + hdrCell('Line total')
    + '<th style="width:56px"></th></tr></thead>'
    + '<tbody id="repair-lines-body">'
    + (rows || '<tr><td colspan="5" style="padding:18px 8px;text-align:center;'
        + 'color:var(--text-dim);font-size:12px">No lines yet — add one from the stock list '
        + 'or type a free-hand line</td></tr>')
    + '</tbody></table>';
}

// The "manual" chip — the one visual marker that says a line was typed rather
// than costed off the BOM. Used on the repair surface and in the BOM table.
function _fhManualChip() {
  return '<span title="Free-hand line — typed on this costing, not from the material list"'
       + ' style="display:inline-block;margin-left:6px;font-size:9px;background:rgba(240,165,0,.18);'
       + 'color:#f0a500;border:1px solid rgba(240,165,0,.5);border-radius:3px;padding:0 5px;'
       + 'letter-spacing:.3px;text-decoration:none">manual</span>';
}

// One BOM-table row for a free-hand OPTIONAL EXTRA. Rendered separately from the
// main row builder because a free-hand line has no bom_id — the id-keyed
// override, exclusion and recipe-badge machinery has nothing to bind to, and
// feeding it an empty id would emit a broken inline handler.
function _fhBomRow(it, gid, collapsed, secEnabled) {
  const line = freeHandLines.find(function (l) { return l.key === it.free_hand_key; });
  const out  = !!it.excluded;
  const dim  = out ? 'text-decoration:line-through;opacity:.5;' : '';
  const money = function (v) { return hasFullCostAccess ? fmt(v || 0) : '••••'; };
  // v1.47 (Michael, 18 Aug) — NEVER disabled on a switched-off section. A
  // disabled tick was the dead end in his report: the line he had just typed
  // showed struck through with no way to select it, so the only route in was
  // "Select all" (~300 items) followed by untickng the other 299. Ticking it
  // now switches the section on for this line alone (see toggleFreeHandLine).
  const tick = line
    ? '<input type="checkbox" ' + (out ? 'checked' : '')
      + ' onclick="event.stopPropagation()"'
      + ' onchange="toggleFreeHandLine(\'' + line.key + '\', this.checked)"'
      + ' title="' + (out ? 'Untick to include this item' : 'Tick to exclude this item') + '"'
      + ' style="cursor:pointer;width:13px;height:13px;vertical-align:middle;margin-right:6px;accent-color:var(--red,#e35d6a)">'
    : '';
  const actions = (line && !justSavedHere)  // v1.49 - saved: no edit / remove (NOT in Edit)
    ? '<button type="button" onclick="event.stopPropagation();editFreeHandLine(\'' + line.key + '\')"'
      + ' title="Edit this line" style="background:none;border:none;cursor:pointer;'
      + 'color:var(--text-dim);font-size:11px;padding:0 3px">✎</button>'
      + '<button type="button" onclick="event.stopPropagation();removeFreeHandLine(\'' + line.key + '\')"'
      + ' title="Remove this line" style="background:none;border:none;cursor:pointer;'
      + 'color:var(--red,#e35d6a);font-size:11px;padding:0 3px">✕</button>'
    : '';
  return '<tr class="calc-grp-row opt-sec-row fh-row" data-cat-group="' + gid + '"'
    + ' data-free-hand-key="' + escHtml(it.free_hand_key || '') + '"'
    + ' style="border-bottom:1px solid rgba(48,54,61,.4);'
    + (collapsed ? 'display:none;' : '') + dim + '">'
    + '<td style="padding:5px 8px">'
    + '<div style="font-size:12px">' + tick + escHtml(it.material) + _fhManualChip() + actions + '</div>'
    + (it.notes ? '<div style="font-size:10px;color:var(--text-dim);margin-top:1px">' + escHtml(it.notes) + '</div>' : '')
    + '</td>'
    + '<td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);color:var(--text-dim);white-space:nowrap">'
    + fmtNum(it.quantity, 2) + ' ' + escHtml(it.unit || '') + '</td>'
    + '<td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);white-space:nowrap">'
    + money(it.unit_price) + '</td>'
    + '<td class="calc-line-cost" style="padding:5px 8px;text-align:right;font-family:var(--font-mono);'
    + 'font-weight:600;white-space:nowrap">'
    + (out ? '<span style="color:var(--text-dim)">—</span>' : money(it.line_cost)) + '</td>'
    + '</tr>';
}

// The "+ Free-hand line" control on an OPTIONAL section header. Offered on every
// optional section (the flag-driven is_optional rule), never keyed off a section
// NAME — v1.42 established that optionality is the flag, not the name.
function _fhSectionBtn(secId, secName) {
  return ' <button type="button" class="calc-bulk-pill-btn"'
    + ' data-free-hand-add="' + (secId != null ? secId : '') + '"'
    + ' onclick="event.stopPropagation();openFreeHandLine(' + (secId != null ? secId : 'null')
    + ', ' + JSON.stringify(secName).replace(/"/g, '&quot;') + ');return false"'
    + ' title="Add an item that isn\'t in the list">'
    + '<span class="costing-state-pill calc-bulk-pill"'
    + ' style="background:rgba(240,165,0,.16);color:#f0a500;border:1px solid rgba(240,165,0,.5)">'
    + '+ Free-hand line</span></button>';
}

// ═══════════════════════════════════════════════════════════════════════════
// v1.50 P3 — REPAIR LINE SOURCES: body categories + reusable templates.
// A repair that replaces a whole body section pulls that section's lines from
// the body template ("+ From body category"); the familiar bundle every repair
// needs is saved once and reused ("+ From template"). Quantities come from the
// SERVER's own body-costing engine (POST /api/repair/category-preview — the
// same _build_bom_items + calculate_bom a body costing runs); template prices
// resolve LIVE from the material list at the moment of use. Nothing here
// recomputes money client-side.
// ═══════════════════════════════════════════════════════════════════════════

// ── The "vehicle being repaired" block ─────────────────────────────────────
// Body type + dims, used ONLY to compute pulled quantities. Sent to the server
// under its own repair_vehicle key — top-level trailer_type_id stays null so
// the costing remains a repair.

function _repairVehicleEl(id) { return document.getElementById(id); }

function onRepairVehicleTypeChange() {
  const sel = _repairVehicleEl('f-repair-vt');
  const opt = sel && sel.selectedOptions ? sel.selectedOptions[0] : null;
  // Prefill EMPTY dims from the body type's defaults — never overwrite typed ones.
  if (opt && opt.value) {
    [['f-repair-len', 'l'], ['f-repair-wid', 'w'], ['f-repair-hei', 'h']].forEach(function (p) {
      const el = _repairVehicleEl(p[0]);
      const d = opt.getAttribute('data-' + p[1]);
      if (el && !el.value && d) el.value = d;
    });
  }
  onRepairVehicleInput();
}

function onRepairVehicleInput() { /* readiness is read fresh at menu-open + click */ }

function _readRepairVehicle() {
  const sel = _repairVehicleEl('f-repair-vt');
  const tid = sel ? +sel.value : NaN;
  const opt = sel && sel.selectedOptions ? sel.selectedOptions[0] : null;
  const num = function (id) {
    const el = _repairVehicleEl(id);
    const v = parseFloat(el ? el.value : '');
    return (isFinite(v) && v > 0) ? v : null;
  };
  const out = {
    trailer_type_id: isFinite(tid) && tid > 0 ? tid : null,
    trailer_name: opt && opt.value ? (opt.getAttribute('data-name') || opt.text) : null,
    length: num('f-repair-len'), width: num('f-repair-wid'), height: num('f-repair-hei'),
  };
  if (!out.trailer_type_id && out.length == null && out.width == null && out.height == null) {
    return null;
  }
  return out;
}

function _repairVehicleReady() {
  const v = _readRepairVehicle();
  return !!(v && v.trailer_type_id && v.length && v.width && v.height);
}

function _setRepairVehicleInputs(v) {
  const set = function (id, val) {
    const el = _repairVehicleEl(id);
    if (el) el.value = val == null ? '' : val;
  };
  set('f-repair-vt', v && v.trailer_type_id ? v.trailer_type_id : '');
  if (window.BodyFamily) BodyFamily.refresh(_repairVehicleEl('f-repair-vt'));
  set('f-repair-len', v ? v.length : null);
  set('f-repair-wid', v ? v.width : null);
  set('f-repair-hei', v ? v.height : null);
}

// ── The source menu ────────────────────────────────────────────────────────

function toggleRepairSourceMenu(ev) {
  if (ev) ev.stopPropagation();
  const menu = document.getElementById('repair-source-menu');
  if (!menu) return;
  if (menu.style.display !== 'none') { menu.style.display = 'none'; return; }
  _renderRepairSourceMenu(menu);
  menu.style.display = '';
}

function _renderRepairSourceMenu(menu) {
  const item = function (label, handler, opts) {
    opts = opts || {};
    // Close the menu first: the container stops propagation (so the document
    // closer never sees this click), which would otherwise leave it hanging
    // open over the modal the item just opened.
    return '<div onclick="toggleRepairSourceMenu();' + handler + '"'
      + ' style="padding:7px 10px;font-size:12px;border-radius:4px;cursor:pointer;'
      + (opts.dim ? 'color:var(--text-dim);opacity:.65;' : 'color:var(--text-head);')
      + '" onmouseover="this.style.background=\'var(--bg-raise)\'"'
      + ' onmouseout="this.style.background=\'\'">' + label
      + (opts.hint ? '<div style="font-size:10px;color:var(--text-dim);margin-top:1px">'
                     + opts.hint + '</div>' : '')
      + '</div>';
  };
  const ready = _repairVehicleReady();
  let html = item('From body category…', 'openCategoryPicker()', {
    dim: !ready,
    hint: ready ? null : 'Set the vehicle’s body type and dimensions first',
  });
  html += item('From template…', 'openTemplatePicker()');
  if (typeof canManageRepairTemplates !== 'undefined' && canManageRepairTemplates) {
    html += '<div style="border-top:1px solid var(--border);margin:4px 2px"></div>';
    html += item('Save lines as a template…', 'openSaveAsTemplate()',
                 { dim: !repairLines.length,
                   hint: repairLines.length ? null : 'Add lines to the repair first' });
    html += item('Manage templates…', 'openTemplateManager()');
  }
  menu.innerHTML = html;
}

// Close the menu on any outside click. Document-level and idempotent, so it is
// safe to attach once at load — nothing here binds to elements that re-render.
document.addEventListener('click', function () {
  const menu = document.getElementById('repair-source-menu');
  if (menu) menu.style.display = 'none';
});

// ── The shared tick-list picker (modal-line-pick) ──────────────────────────
// One modal, three flows: category preview, template preview, save-as-template.
// Ticked = INCLUDED (picker semantics — the red table ticks are the opposite
// and stay untouched). All money shown is the SERVER's.

let _lpMode = null;    // 'category' | 'template' | 'save'
let _lpStep = null;    // 'cats' | 'tpls' | 'lines'
let _lpRows = [];      // [{ticked, disabled, group, line:{...}}]
let _lpCats = [];      // [{name, checked}]
let _lpTplId = null;   // template being previewed

function _lpMoney(v) { return hasFullCostAccess ? fmt(v || 0) : '••••'; }

function _lpError(msg) {
  const el = document.getElementById('lp-error');
  if (!el) return;
  if (!msg) { el.style.display = 'none'; el.textContent = ''; return; }
  el.textContent = msg;
  el.style.display = '';
}

function _lpOpen(mode, title, note) {
  _lpMode = mode;
  _lpRows = [];
  _lpError(null);
  document.getElementById('lp-title').textContent = title;
  document.getElementById('lp-note').textContent = note || '';
  document.getElementById('lp-save-fields').style.display = mode === 'save' ? '' : 'none';
  document.getElementById('lp-summary').textContent = '';
  const btn = document.getElementById('lp-primary-btn');
  btn.style.display = 'none';
  document.getElementById('lp-list').innerHTML =
    '<div style="padding:16px;text-align:center;color:var(--text-dim);font-size:12px">Loading…</div>';
  openModal('modal-line-pick');
}

function lpPrimaryAction() {
  if (_lpMode === 'category' && _lpStep === 'cats') return _lpPreviewCategories();
  if (_lpMode === 'save') return _lpSaveTemplate();
  return _lpAddSelected();
}

// ── Flow 1: from body category ─────────────────────────────────────────────

async function openCategoryPicker() {
  if (_linesLocked('added to')) return;
  if (!_repairVehicleReady()) {
    toast('Set the vehicle’s body type and dimensions first — the block sits '
          + 'under Type of repair.', 'warn');
    return;
  }
  const v = _readRepairVehicle();
  _lpOpen('category', '+ From body category',
          'Pick the sections of ' + (v.trailer_name || 'this body type')
          + ' to pull in. Quantities are computed for '
          + v.length + ' × ' + v.width + ' × ' + v.height + ' m by the same '
          + 'engine a body costing uses.');
  _lpStep = 'cats';
  try {
    const data = await api('GET', '/api/repair/body-categories?trailer_type_id=' + v.trailer_type_id);
    _lpCats = (data.categories || []).map(function (c) {
      return { name: c.name, checked: false };
    });
    _lpRenderCategories();
  } catch (e) {
    document.getElementById('lp-list').innerHTML = '';
    _lpError('Could not load the categories: ' + e.message);
  }
}

function _lpRenderCategories() {
  const wrap = document.getElementById('lp-list');
  if (!_lpCats.length) {
    wrap.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-dim);'
      + 'font-size:12px">This body type has no categories</div>';
    return;
  }
  wrap.innerHTML = _lpCats.map(function (c, i) {
    return '<label style="display:flex;gap:8px;align-items:center;padding:7px 10px;cursor:pointer;'
      + 'border-bottom:1px solid rgba(48,54,61,.5);font-size:12px;color:var(--text-head)">'
      + '<input type="checkbox" ' + (c.checked ? 'checked' : '')
      + ' onchange="lpToggleCat(' + i + ', this.checked)"'
      + ' style="cursor:pointer;width:13px;height:13px;accent-color:var(--blue)">'
      + escHtml(c.name) + '</label>';
  }).join('');
  _lpUpdateCatButton();
}

function lpToggleCat(i, checked) {
  if (_lpCats[i]) _lpCats[i].checked = !!checked;
  _lpUpdateCatButton();
}

function _lpUpdateCatButton() {
  const n = _lpCats.filter(function (c) { return c.checked; }).length;
  const btn = document.getElementById('lp-primary-btn');
  btn.style.display = '';
  btn.disabled = !n;
  btn.textContent = 'Preview lines';
  document.getElementById('lp-summary').textContent =
    n ? n + (n === 1 ? ' category' : ' categories') + ' picked' : 'Pick at least one category';
}

async function _lpPreviewCategories() {
  const v = _readRepairVehicle();
  const chosen = _lpCats.filter(function (c) { return c.checked; })
                        .map(function (c) { return c.name; });
  if (!chosen.length || !v) return;
  _lpError(null);
  const btn = document.getElementById('lp-primary-btn');
  btn.disabled = true;
  btn.textContent = 'Computing…';
  try {
    const data = await api('POST', '/api/repair/category-preview', {
      trailer_type_id: v.trailer_type_id,
      dimensions: { length: v.length, width: v.width, height: v.height },
      categories: chosen,
    });
    _lpRows = (data.lines || []).map(function (ln) {
      return { ticked: true, disabled: false, group: ln.category, line: ln };
    });
    _lpStep = 'lines';
    document.getElementById('lp-note').textContent =
      'Every line starts ticked — untick what the repair does not need, then Add selected. '
      + 'Added lines are ordinary repair lines: edit, re-price or remove them freely.';
    _lpRenderLines();
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Preview lines';
    _lpError(e.message);
  }
}

// ── Flow 2: from template ──────────────────────────────────────────────────

async function openTemplatePicker() {
  if (_linesLocked('added to')) return;
  _lpOpen('template', '+ From template',
          'Pick a saved bundle. Its lines are priced at TODAY’s material-list '
          + 'prices — templates never store money.');
  _lpStep = 'tpls';
  try {
    const tpls = await api('GET', '/api/repair-templates');
    _lpRenderTemplates(tpls);
  } catch (e) {
    document.getElementById('lp-list').innerHTML = '';
    _lpError('Could not load the templates: ' + e.message);
  }
}

function _lpRenderTemplates(tpls) {
  const wrap = document.getElementById('lp-list');
  if (!tpls.length) {
    wrap.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-dim);font-size:12px">'
      + 'No templates yet' + (typeof canManageRepairTemplates !== 'undefined' && canManageRepairTemplates
        ? ' — tick lines on a repair and use “Save lines as a template”' : '') + '</div>';
    return;
  }
  wrap.innerHTML = tpls.map(function (t) {
    return '<div onclick="lpPickTemplate(' + t.id + ')" title="Preview this template"'
      + ' style="display:flex;gap:8px;align-items:baseline;padding:7px 10px;cursor:pointer;'
      + 'border-bottom:1px solid rgba(48,54,61,.5)"'
      + ' onmouseover="this.style.background=\'var(--bg-raise)\'"'
      + ' onmouseout="this.style.background=\'\'">'
      + '<span style="flex:1;font-size:12px;color:var(--text-head)">' + escHtml(t.name) + '</span>'
      + (t.description ? '<span style="font-size:10px;color:var(--text-dim)">'
         + escHtml(t.description) + '</span>' : '')
      + '<span style="font-size:10px;color:var(--text-dim);font-family:var(--font-mono)">'
      + t.line_count + (t.line_count === 1 ? ' line' : ' lines') + '</span>'
      + '</div>';
  }).join('');
  document.getElementById('lp-summary').textContent = tpls.length
    + (tpls.length === 1 ? ' template' : ' templates');
}

async function lpPickTemplate(id) {
  _lpError(null);
  try {
    const data = await api('GET', '/api/repair-templates/' + id + '/expand');
    _lpTplId = id;
    _lpRows = (data.lines || []).map(function (ln) {
      return { ticked: !ln.unavailable, disabled: !!ln.unavailable, group: null, line: ln };
    });
    _lpStep = 'lines';
    document.getElementById('lp-title').textContent = '+ From template · ' + data.name;
    document.getElementById('lp-note').textContent =
      'Prices shown are today’s material-list prices. A line without one is '
      + 'priced when you type it on the repair. Untick what you do not need, then Add selected.';
    _lpRenderLines();
  } catch (e) {
    _lpError(e.message);
  }
}

// ── Flow 3: save the ticked repair lines as a template ─────────────────────

function openSaveAsTemplate() {
  if (!repairLines.length) {
    toast('Add lines to the repair first — a template saves the lines you tick.', 'warn');
    return;
  }
  _lpOpen('save', 'Save as template',
          'Tick the lines this template should carry. Quantities are saved as '
          + 'defaults; PRICES ARE NOT SAVED — every use prices from the material '
          + 'list of that day.');
  document.getElementById('lp-tpl-name').value = '';
  document.getElementById('lp-tpl-desc').value = '';
  _lpStep = 'lines';
  _lpRows = repairLines.map(function (l) {
    return { ticked: !l.excluded, disabled: false, group: null, line: l };
  });
  _lpRenderLines();
  const nameEl = document.getElementById('lp-tpl-name');
  if (nameEl) nameEl.focus();
}

// ── Shared line list rendering ─────────────────────────────────────────────

function _lpRenderLines() {
  const wrap = document.getElementById('lp-list');
  const save = _lpMode === 'save';
  let html = '<table style="width:100%;border-collapse:collapse"><thead>'
    + '<tr style="border-bottom:1px solid var(--border)">'
    + '<th style="text-align:left;padding:4px 8px;font-size:10px;letter-spacing:1px;'
    + 'text-transform:uppercase;color:var(--text-dim)">Add?</th>'
    + '<th style="text-align:left;padding:4px 8px;font-size:10px;letter-spacing:1px;'
    + 'text-transform:uppercase;color:var(--text-dim)">Line</th>'
    + '<th style="text-align:right;padding:4px 8px;font-size:10px;letter-spacing:1px;'
    + 'text-transform:uppercase;color:var(--text-dim)">Qty</th>'
    + '<th style="text-align:right;padding:4px 8px;font-size:10px;letter-spacing:1px;'
    + 'text-transform:uppercase;color:var(--text-dim)">' + (save ? 'Price' : 'Unit price') + '</th>'
    + (save ? '' : '<th style="text-align:right;padding:4px 8px;font-size:10px;'
       + 'letter-spacing:1px;text-transform:uppercase;color:var(--text-dim)">Line total</th>')
    + '</tr></thead><tbody>';
  let lastGroup = null;
  _lpRows.forEach(function (row, i) {
    if (row.group && row.group !== lastGroup) {
      lastGroup = row.group;
      html += '<tr><td colspan="5" style="padding:6px 8px 3px;font-size:10px;letter-spacing:1px;'
        + 'text-transform:uppercase;color:var(--blue-hi);font-weight:700">'
        + escHtml(row.group) + '</td></tr>';
    }
    const ln = row.line;
    const dim = row.ticked ? '' : 'opacity:.55;';
    let priceCell, totalCell;
    if (save) {
      // No money is saved into a template — say where the price will come from.
      priceCell = '<span style="font-size:10px;color:var(--text-dim)">'
        + (ln.material_id ? 'list price at use' : 'typed at use') + '</span>';
      totalCell = '';
    } else if (ln.unavailable) {
      priceCell = '<span style="font-size:10px;color:var(--red,#e35d6a)">no longer in the list</span>';
      totalCell = '<td style="padding:5px 8px;text-align:right;color:var(--text-dim)">—</td>';
    } else if (ln.unit_price == null) {
      priceCell = '<span style="font-size:10px;color:var(--text-dim)">typed at use</span>';
      totalCell = '<td style="padding:5px 8px;text-align:right;color:var(--text-dim)">—</td>';
    } else {
      priceCell = '<span style="font-family:var(--font-mono);font-size:12px">'
        + _lpMoney(ln.unit_price) + '</span>';
      const tot = ln.line_total != null ? ln.line_total : (ln.qty || 0) * ln.unit_price;
      totalCell = '<td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);'
        + 'font-size:12px;font-weight:600;white-space:nowrap">' + _lpMoney(tot) + '</td>';
    }
    html += '<tr style="border-bottom:1px solid rgba(48,54,61,.4);' + dim + '">'
      + '<td style="padding:5px 8px;width:38px">'
      + '<input type="checkbox" ' + (row.ticked ? 'checked' : '') + (row.disabled ? ' disabled' : '')
      + ' onchange="lpToggleRow(' + i + ', this.checked)"'
      + ' style="cursor:pointer;width:13px;height:13px;accent-color:var(--blue)"></td>'
      + '<td style="padding:5px 8px;font-size:12px;color:var(--text-head)">'
      + escHtml(ln.description || '')
      + (ln.origin ? ' ' + _fhOriginChip(ln.origin) : '')
      + (ln.formula_error
         ? ' <span title="The body template’s formula could not compute here — check the quantity"'
           + ' style="font-size:10px;color:var(--red,#e35d6a)">⚠ check qty</span>' : '')
      + (ln.notes ? '<div style="font-size:10px;color:var(--text-dim)">' + escHtml(ln.notes) + '</div>' : '')
      + '</td>'
      + '<td style="padding:5px 8px;text-align:right;font-family:var(--font-mono);font-size:12px;'
      + 'color:var(--text-dim);white-space:nowrap">' + fmtNum(ln.qty || 0, 2) + ' '
      + escHtml(ln.unit || '') + '</td>'
      + '<td style="padding:5px 8px;text-align:right;white-space:nowrap">' + priceCell + '</td>'
      + totalCell
      + '</tr>';
  });
  html += '</tbody></table>';
  wrap.innerHTML = html;
  const btn = document.getElementById('lp-primary-btn');
  btn.style.display = '';
  btn.textContent = _lpMode === 'save' ? 'Save template' : 'Add selected';
  _lpUpdateSummary();
}

function lpToggleRow(i, checked) {
  if (_lpRows[i] && !_lpRows[i].disabled) _lpRows[i].ticked = !!checked;
  _lpRenderLines();
}

function _lpUpdateSummary() {
  const ticked = _lpRows.filter(function (r) { return r.ticked; });
  const btn = document.getElementById('lp-primary-btn');
  btn.disabled = !ticked.length;
  let txt = ticked.length + ' of ' + _lpRows.length + ' lines ticked';
  if (_lpMode !== 'save') {
    const total = ticked.reduce(function (s, r) {
      const ln = r.line;
      if (ln.unavailable || ln.unit_price == null) return s;
      return s + (ln.line_total != null ? ln.line_total : (ln.qty || 0) * ln.unit_price);
    }, 0);
    txt += ' · ' + _lpMoney(total);
  }
  document.getElementById('lp-summary').textContent = txt;
}

// ── Inserting picked lines ─────────────────────────────────────────────────

function _lpAddSelected() {
  const ticked = _lpRows.filter(function (r) { return r.ticked && !r.disabled; });
  if (!ticked.length) return;
  ticked.forEach(function (r) {
    const ln = r.line;
    if (_lpMode === 'template' && ln.kind === 'stock') {
      // A stock template line stays a stock line: the catalogue owns its
      // identity and the server re-resolves its price at every calculate.
      repairLines.push({
        kind: 'stock', key: _fhKey(),
        description: ln.description || '', qty: ln.qty || 1,
        unit: ln.unit || 'each', unit_price: +(ln.unit_price || 0),
        notes: ln.notes || null, material_id: +ln.material_id,
        bom_section_id: null, category: null,
        origin: ln.origin || null, excluded: false,
      });
    } else {
      // A pulled category line, or a free-hand template line: an ordinary
      // free-hand repair line — editable, removable, priced as shown (the
      // category snapshot, today's list price, or 0 to be typed).
      repairLines.push({
        kind: 'free_hand', key: _fhKey(),
        description: String(ln.description || '').toUpperCase(),
        qty: ln.qty || 0,
        unit: ln.unit || 'each',
        unit_price: ln.unit_price != null ? +ln.unit_price : 0,
        notes: ln.notes || null,
        material_id: ln.material_id != null ? +ln.material_id : null,
        bom_section_id: null, category: null,
        origin: (_lpMode === 'category' ? (ln.category || null) : (ln.origin || null)),
        excluded: false,
      });
    }
  });
  closeModal('modal-line-pick');
  toast('Added ' + ticked.length + (ticked.length === 1 ? ' line' : ' lines'), 'success');
  _fhAfterChange();
}

// ── Saving a template ──────────────────────────────────────────────────────

async function _lpSaveTemplate() {
  const name = String(document.getElementById('lp-tpl-name').value || '').trim();
  if (!name) {
    _lpError('Give the template a name.');
    const el = document.getElementById('lp-tpl-name');
    if (el) el.focus();
    return;
  }
  const ticked = _lpRows.filter(function (r) { return r.ticked; });
  if (!ticked.length) { _lpError('Tick at least one line.'); return; }
  const lines = ticked.map(function (r) {
    const l = r.line;
    return {
      kind: l.kind === 'stock' ? 'stock' : 'free_hand',
      material_id: l.material_id || null,
      description: l.description, qty: l.qty, unit: l.unit,
      notes: l.notes || null, origin: l.origin || null,
    };
  });
  const btn = document.getElementById('lp-primary-btn');
  btn.disabled = true;
  try {
    const tpl = await api('POST', '/api/repair-templates', {
      name: name,
      description: String(document.getElementById('lp-tpl-desc').value || '').trim() || null,
      lines: lines,
    });
    closeModal('modal-line-pick');
    toast('Template “' + tpl.name + '” saved · ' + tpl.line_count
          + (tpl.line_count === 1 ? ' line' : ' lines'), 'success');
  } catch (e) {
    btn.disabled = false;
    _lpError('Could not save the template: ' + e.message);
  }
}

// ── Manage templates (rename / retire / restore) ───────────────────────────

let _tplmRows = [];

async function openTemplateManager() {
  openModal('modal-tpl-manage');
  await _tplmReload();
}

async function _tplmReload() {
  const wrap = document.getElementById('tplm-list');
  try {
    _tplmRows = await api('GET', '/api/repair-templates?include_retired=1');
  } catch (e) {
    wrap.innerHTML = '<div style="padding:16px;text-align:center;color:var(--red);font-size:12px">'
      + 'Could not load the templates: ' + escHtml(e.message) + '</div>';
    return;
  }
  if (!_tplmRows.length) {
    wrap.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-dim);font-size:12px">'
      + 'No templates yet — tick lines on a repair and use “Save lines as a template”</div>';
    return;
  }
  wrap.innerHTML = _tplmRows.map(function (t, i) {
    const retired = !!t.retired_at;
    return '<div style="border-bottom:1px solid rgba(48,54,61,.5);padding:7px 10px;'
      + (retired ? 'opacity:.6;' : '') + '">'
      + '<div style="display:flex;gap:8px;align-items:center">'
      + '<input class="form-control" type="text" id="tplm-name-' + t.id + '"'
      + ' value="' + escHtml(t.name) + '" maxlength="200"'
      + ' style="flex:1;font-size:12px;padding:3px 6px"'
      + ' oninput="_tplmNameChanged(' + t.id + ')"/>'
      + '<button type="button" class="btn btn-outline btn-sm" id="tplm-save-' + t.id + '"'
      + ' style="display:none" onclick="tplmRename(' + t.id + ')">Save name</button>'
      + '<span style="font-size:10px;color:var(--text-dim);font-family:var(--font-mono);'
      + 'white-space:nowrap">' + t.line_count + (t.line_count === 1 ? ' line' : ' lines') + '</span>'
      + (retired
        ? '<span style="font-size:9px;background:rgba(240,165,0,.16);color:#f0a500;'
          + 'border:1px solid rgba(240,165,0,.5);border-radius:3px;padding:1px 5px">retired</span>'
          + '<button type="button" class="btn btn-outline btn-sm" onclick="tplmRestore(' + t.id + ')">Restore</button>'
        : '<button type="button" class="btn btn-outline btn-sm" onclick="tplmRetire(' + t.id + ')">Retire</button>')
      + '<button type="button" class="btn btn-outline btn-sm" onclick="tplmToggleLines(' + t.id + ')">Lines</button>'
      + '</div>'
      + (t.description ? '<div style="font-size:10px;color:var(--text-dim);margin-top:2px">'
         + escHtml(t.description) + '</div>' : '')
      + '<div style="font-size:10px;color:var(--text-dim);margin-top:2px">'
      + (t.created_by ? 'by ' + escHtml(t.created_by) : '')
      + (retired && t.retired_by ? ' · retired by ' + escHtml(t.retired_by) : '')
      + '</div>'
      + '<div id="tplm-lines-' + t.id + '" style="display:none;margin:4px 0 2px;padding-left:8px;'
      + 'border-left:2px solid var(--border)"></div>'
      + '</div>';
  }).join('');
}

function _tplmNameChanged(id) {
  const t = _tplmRows.find(function (x) { return x.id === id; });
  const input = document.getElementById('tplm-name-' + id);
  const btn = document.getElementById('tplm-save-' + id);
  if (t && input && btn) {
    btn.style.display = input.value.trim() && input.value.trim() !== t.name ? '' : 'none';
  }
}

async function tplmRename(id) {
  const input = document.getElementById('tplm-name-' + id);
  const name = String(input ? input.value : '').trim();
  if (!name) { toast('Give the template a name.', 'warn'); return; }
  try {
    await api('PUT', '/api/repair-templates/' + id, { name: name });
    toast('Renamed to “' + name + '”', 'success');
    await _tplmReload();
  } catch (e) {
    toast('Rename failed: ' + e.message, 'error');
  }
}

async function tplmRetire(id) {
  try {
    await api('POST', '/api/repair-templates/' + id + '/retire');
    toast('Template retired — it is hidden from the picker. Restore brings it back.', 'success');
    await _tplmReload();
  } catch (e) {
    toast('Retire failed: ' + e.message, 'error');
  }
}

async function tplmRestore(id) {
  try {
    await api('POST', '/api/repair-templates/' + id + '/restore');
    toast('Template restored — it is back in the picker.', 'success');
    await _tplmReload();
  } catch (e) {
    toast('Restore failed: ' + e.message, 'error');
  }
}

async function tplmToggleLines(id) {
  const box = document.getElementById('tplm-lines-' + id);
  if (!box) return;
  if (box.style.display !== 'none') { box.style.display = 'none'; return; }
  box.innerHTML = '<div style="font-size:11px;color:var(--text-dim);padding:4px 0">Loading…</div>';
  box.style.display = '';
  try {
    const data = await api('GET', '/api/repair-templates/' + id);
    box.innerHTML = (data.lines || []).map(function (ln) {
      return '<div style="display:flex;gap:8px;font-size:11px;padding:2px 0;color:var(--text-head)">'
        + '<span style="flex:1">' + escHtml(ln.description)
        + (ln.origin ? ' ' + _fhOriginChip(ln.origin) : '')
        + (ln.unavailable ? ' <span style="font-size:9px;color:var(--red,#e35d6a)">'
           + 'no longer in the list</span>' : '')
        + '</span>'
        + '<span style="font-family:var(--font-mono);color:var(--text-dim)">'
        + fmtNum(ln.qty || 0, 2) + ' ' + escHtml(ln.unit || '') + '</span>'
        + '</div>';
    }).join('') || '<div style="font-size:11px;color:var(--text-dim)">No lines</div>';
  } catch (e) {
    box.innerHTML = '<div style="font-size:11px;color:var(--red)">' + escHtml(e.message) + '</div>';
  }
}

// ── The origin chip ────────────────────────────────────────────────────────
// The one visual marker that says WHERE a pulled line came from ("SIDES",
// "FLOOR", ...). Sits beside the stock/manual chips and rides the saved
// costing, so a reopened repair still shows its provenance.

function _fhOriginChip(origin) {
  return '<span title="Pulled from ' + escHtml(origin) + '"'
    + ' style="display:inline-block;margin-left:6px;font-size:9px;background:rgba(63,185,80,.14);'
    + 'color:var(--green,#3fb950);border:1px solid rgba(63,185,80,.45);border-radius:3px;'
    + 'padding:0 5px;letter-spacing:.3px;text-decoration:none">' + escHtml(origin) + '</span>';
}

// NB: the live line total is wired with inline oninput= on #fh-qty and
// #fh-unit-price in calculator.html, NOT with addEventListener here. Attaching
// from the tail of this file made the wiring depend on load timing and produced
// an intermittently blank line total (caught by a second §3.4 journey run); the
// inline form is also the idiom the rest of this template already uses.
