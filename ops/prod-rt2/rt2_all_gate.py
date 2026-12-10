"""RT14 — the All AFTER the deploy against the All BEFORE it, cell for cell (the CLI's five packs). READ ONLY.

    python rt2_all_gate.py <before-reports-dir> <after-reports-dir> <review_by_from> <review_by_to>

The UAT gate (RT12_RULING_3; RT14_DISPATCH default 2): every cell of every pack reads the same after the deploy as
before it — its status, its base status, the Excel and MES totals to the cent, and the accepted entry it rests on.
ONE change is allowed (RT14_RETURN_1): #238 renewed the prod list's review_by dates (<from> -> <to>) and nothing else
in it, so a cell that read EXPIRED before (its entry past <from>) reads ACCEPTED after, resting on the same entry
with review_by <to> — every other field of the cell and of the entry unchanged. After the deploy no cell may read
EXPIRED. Reads the two runs' prod_<pack>.json reports only; writes nothing; touches no database.
Exit 0 = before = after (with that one change), 1 = a cell moved (each named), 2 = a report missing or unreadable.
"""
from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

PACKS = ("smoke", "chillers", "freezers", "icecream", "explosive")
STATUSES = ("PASS", "ACCEPTED", "SKIP", "UNVERIFIABLE", "EXPIRED", "FLAG", "PRESENCE", "UNMAPPED", "NO_GOLDEN")
RENEWABLE = {("EXPIRED", "ACCEPTED"), ("ACCEPTED", "ACCEPTED")}


def money(v):
    return None if v is None else round(float(v), 2)


def sig(c: dict) -> tuple:
    """What the page and the CLI compare (rt2_all_compare.sig): status, base status, totals to the cent."""
    return (c["status"], c.get("base_status"), money(c.get("excel_total")), money(c.get("mes_total")))


def entry(c: dict, *, drop_review_by: bool) -> str | None:
    """The accepted entry (and any 'also' entries) the cell rests on, as a canonical string; None if it rests on none."""
    a = c.get("accepted")
    if not a:
        return None

    def one(d: dict) -> dict:
        return {k: v for k, v in d.items() if k != "also" and not (drop_review_by and k == "review_by")}
    return json.dumps({**one(a), "also": [one(o) for o in a.get("also") or []]}, sort_keys=True, default=str)


def review_bys(c: dict) -> set:
    a = c.get("accepted") or {}
    return {str(d.get("review_by")) for d in [a, *(a.get("also") or [])]} if a else set()


def judge(b: dict, a: dict, frm: str, to: str) -> str:
    """'same' | 'renewed' (the one allowed change) | 'moved'."""
    if sig(b) == sig(a) and entry(b, drop_review_by=False) == entry(a, drop_review_by=False):
        return "same"
    if ((b["status"], a["status"]) in RENEWABLE and sig(b)[1:] == sig(a)[1:]
            and entry(b, drop_review_by=True) is not None
            and entry(b, drop_review_by=True) == entry(a, drop_review_by=True)
            and review_bys(b) == {frm} and review_bys(a) == {to}):
        return "renewed"
    return "moved"


def load(d: Path, pack: str) -> dict:
    """{(pack, scenario, section excel, section mes, n): cell} — n numbers repeats of one key, in report order."""
    cells = json.loads((d / f"prod_{pack}.json").read_text(encoding="utf-8"))["cells"]
    seen: Counter = Counter()
    out = {}
    for c in cells:
        k = (pack, c["scenario_id"], c.get("section_excel") or "", c.get("section_mes") or "")
        out[k + (seen[k],)] = c
        seen[k] += 1
    return out


def counts_line(cells) -> str:
    cnt = Counter(c["status"] for c in cells)
    return "  ".join(f"{s} {cnt[s]}" for s in STATUSES if cnt.get(s)) + f"  (cells {sum(cnt.values())})"


def name(k: tuple) -> str:
    return f"{k[0]} | {k[1]} | {k[2] or k[3]}" + (f" #{k[4] + 1}" if k[4] else "")


def main(before_dir: str, after_dir: str, frm: str, to: str) -> int:
    before: dict = {}
    after: dict = {}
    print(f"All before: {before_dir}\nAll after:  {after_dir}\nthe one allowed change: EXPIRED -> ACCEPTED, the "
          f"cell's entry the same but review_by {frm} -> {to} (#238)\n")
    for p in PACKS:
        try:
            b, a = load(Path(before_dir), p), load(Path(after_dir), p)
        except (OSError, ValueError, KeyError) as e:
            print(f"BEFORE_EQUALS_AFTER: no — the {p} report cannot be read ({type(e).__name__}: {e})")
            return 2
        print(f"   {p:<10} before {counts_line(b.values())}")
        print(f"   {'':<10} after  {counts_line(a.values())}")
        before.update(b)
        after.update(a)
    only_b = sorted(set(before) - set(after))
    only_a = sorted(set(after) - set(before))
    verdict = {k: judge(before[k], after[k], frm, to) for k in sorted(set(before) & set(after))}
    tally = Counter(verdict.values())
    moved = [k for k, v in verdict.items() if v == "moved"]
    still = sorted(k for k, c in after.items() if c["status"] == "EXPIRED")
    print(f"\ncells: before {len(before)}, after {len(after)}; the same {tally['same']}, renewed {tally['renewed']} "
          f"(review_by {frm} -> {to} only), moved {len(moved)}, before only {len(only_b)}, after only {len(only_a)}, "
          f"EXPIRED after {len(still)}")
    for k in moved[:40]:
        b, a = before[k], after[k]
        extra = ""
        if sig(b)[1:] == sig(a)[1:] and entry(b, drop_review_by=False) != entry(a, drop_review_by=False):
            rest = "the same" if entry(b, drop_review_by=True) == entry(a, drop_review_by=True) else "changed"
            extra = f" (the entry: review_by {sorted(review_bys(b))} -> {sorted(review_bys(a))}, its other fields {rest})"
        print(f"   MOVED {name(k)}: before {sig(b)} · after {sig(a)}{extra}")
    for k in (only_b + only_a)[:20]:
        print(f"   ONLY {'before' if k in before else 'after '} {name(k)}")
    for k in still[:20]:
        print(f"   STILL EXPIRED {name(k)}: {after[k].get('reason')}")
    equal = not (moved or only_b or only_a or still)
    print(f"BEFORE_EQUALS_AFTER: {'yes' if equal else 'no'} ({tally['same']} the same, {tally['renewed']} renewed, "
          f"of {max(len(before), len(after))} cells)")
    return 0 if equal else 1


if __name__ == "__main__":
    if len(sys.argv) != 5:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(*sys.argv[1:5]))
