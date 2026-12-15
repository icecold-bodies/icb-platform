"""RT15 build — the mirror proof of the manifest: the REAL tool, through its command line, on prod's own rows.

    cd backend; DATABASE_URL=.../icb_prodmirror SESSION_SECRET=x python ../ops/prod-rt15/changelist/prove.py <prod read dir> <out dir> [seed]

<prod read dir> holds all.json, rt15_prod.json and impact.json (the list Burt signs). The local prod mirror only:
 1. load prod's snapshot, then everything the snapshot leaves out and the manifest's guards look at: every other plywood
    record, every other body's line on one, and the 14 Settings drafts byte for byte;
 2. save 28 quotes through the app (14 bodies, double and single rear door) and a repair on a record that is retired;
    `seed` stops here and leaves them: the mirror as the apply kit's rehearsal (sim/run_data_sim.sh) wants it;
 3. the manifest Burt signed (docs/audit/rt15_2026-12/answers.yaml, RT15_RULING_2), made again here, must be the
    committed manifest_finn.yaml byte for byte: the file proved is the file staged;
 4. negative controls on it: a wrong current value, a line re-priced by a cent, a draft saved again, a stranger line on a
    FINN record. Each must abort the WHOLE apply: exit 2, every pricing table byte for byte as it was;
 5. dry-run, apply, a second dry-run and a second APPLY that change nothing; cost the 14 bodies by the engine, opening
    on the draft's own choices, and print each body's change; re-open all 28 quotes (every line and total to the cent,
    the stored copy untouched); revert; every pricing table byte for byte as before.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parents[2] / "backend"
sys.path[:0] = [str(HERE), str(BACKEND)]
from impact import cost_all, goldens, opening_probe, scenario  # noqa: E402
from manifest import render, stored_draft, trim  # noqa: E402
from plan import HOLD, Draft, build, cents, stop  # noqa: E402

TABLES = ("materials", "bill_of_materials", "configurator_drafts", "bom_override_history", "price_history", "calculations",
          "trailer_types")
Q = list(HOLD)
AUDIT = HERE.parents[2] / "docs" / "audit" / "rt15_2026-12"
RETIRED = 957                    # 18 MM PF PLYWOOD: off every line, retired by the change
LOG: list[str] = []


def say(text: str) -> None:
    print(text, flush=True)
    LOG.append(text)


def need(ok: bool, text: str) -> None:
    if not ok:
        stop("PROOF FAILED: " + text)
    say(f"  ok  {text}")


def seed(conn, folder: Path, prod: dict) -> None:
    """Everything the guards look at that the 15-body snapshot does not carry."""
    from sqlalchemy import text
    have = set(conn.execute(text("select id from materials")).scalars())
    extra = [m for m in prod["materials"] if m["id"] not in have]
    for m in extra:
        conn.execute(text(f"insert into materials ({', '.join(m)}) values ({', '.join(':' + k for k in m)})"),
                     {**m, "last_updated": _when(m["last_updated"])})
    for tid, name, active in sorted({(ln["trailer_type_id"], ln["body"], ln["body_active"]) for ln in prod["lines"]
                                     if ln["trailer_type_id"] is not None and ln["body"]}):
        conn.execute(text("insert into trailer_types (id, name, is_active, configurator_v2) "
                          "values (:i, :n, :a, false) on conflict (id) do nothing"),
                     {"i": tid, "n": name, "a": bool(active)})
    have = set(conn.execute(text("select id from bill_of_materials")).scalars())
    n = 0
    for ln in prod["lines"]:
        if ln["id"] in have:
            continue
        row = {k: v for k, v in ln.items() if k not in ("body", "body_active")}
        for mid in {row["material_id"], row["body_option_linked_id"]} - {None}:       # a line linked to a plywood label
            conn.execute(text("insert into materials (id, name, is_active) values (:i, '(not in the read)', true) "
                              "on conflict (id) do nothing"), {"i": mid})
        row["price_updated_at"] = _when(row["price_updated_at"])
        row["bom_section_id"] = conn.execute(text("select id from bom_sections where id = :i"),
                                             {"i": row["bom_section_id"]}).scalar()
        row["trailer_type_id"] = conn.execute(text("select id from trailer_types where id = :i"),
                                              {"i": row["trailer_type_id"]}).scalar()
        conn.execute(text(f"insert into bill_of_materials ({', '.join(row)}) values ({', '.join(':' + k for k in row)})"), row)
        n += 1
    conn.execute(text("delete from configurator_drafts"))
    for d in prod["drafts"]:
        conn.execute(text("insert into configurator_drafts (trailer_type_id, payload, updated_at) values (:t, :p, :u)"),
                     {"t": d["trailer_type_id"], "p": stored_draft(prod, d["trailer_type_id"]), "u": _when(d["updated_at"])})
    for t in ("materials", "bill_of_materials", "configurator_drafts", "trailer_types"):
        conn.execute(text(f"select setval('{t}_id_seq', greatest((select max(id) from {t}), (select last_value from {t}_id_seq)))"))
    say(f"  ok  the mirror = prod's snapshot + {len(extra)} other plywood records, {n} other bodies' lines, "
        f"{len(prod['drafts'])} drafts (each rebuilt to prod's own sha256)")


def _when(v):
    from datetime import datetime
    return datetime.fromisoformat(v) if v else None


def unseed(conn, prod: dict) -> None:
    """Back to a plain snapshot: what an earlier run of this proof seeded or saved goes first."""
    from sqlalchemy import text
    conn.execute(text("delete from calculations where customer_id in (select id from customers where name like 'RT15 PROOF%')"))
    conn.execute(text("delete from customers where name like 'RT15 PROOF%'"))
    conn.execute(text("delete from configurator_drafts"))
    conn.execute(text("delete from bom_override_history"))
    conn.execute(text("delete from price_history"))
    ids = [ln["id"] for ln in prod["lines"]]
    conn.execute(text("delete from bill_of_materials where id = any(:i) or trailer_type_id <> all(:t)"),
                 {"i": ids, "t": SNAPSHOT_BODIES})
    conn.execute(text("delete from trailer_types where id <> all(:t)"), {"t": SNAPSHOT_BODIES})
    conn.execute(text("delete from materials m where not exists (select 1 from bill_of_materials b where b.material_id = m.id "
                      "or b.body_option_linked_id = m.id)"))


SNAPSHOT_BODIES: list[int] = []


def prints(conn) -> dict[str, str]:
    from sqlalchemy import text
    return {t: conn.execute(text(f"select count(*) || ' rows ' || coalesce(md5(string_agg(md5(t::text), '' order by id)), '-') "
                                 f"from {t} t")).scalar_one() for t in TABLES}


def tool(*args: str) -> tuple[int, str]:
    r = subprocess.run([sys.executable, "tools/audit_pricing_corrections.py", "--target", "mirror", *args], cwd=BACKEND,
                       capture_output=True, text=True, encoding="utf-8", env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    return r.returncode, r.stdout + r.stderr


class Quotes:
    """28 quotes saved through the app before the change, re-opened through the app after it."""

    def __init__(self, prod: dict, plan: dict, golden: dict):
        import app.main as m
        from sqlalchemy.orm import Session
        from starlette.testclient import TestClient
        from app.database import Customer, SessionLocal, User, UserSession, engine
        self.http = TestClient(m.app)
        self.http.__enter__()
        sid = f"rt15-{uuid.uuid4().hex[:12]}"
        with SessionLocal() as db:
            u = db.query(User).order_by(User.id).first()
            db.merge(UserSession(id=sid, user_id=u.id, role=u.role, expires_at=None, csrf_token="rt15"))
            rows = {d: Customer(name=f"RT15 PROOF {d}") for d in ("drd", "srd")}       # one open costing per customer and body
            db.add_all(rows.values())
            db.commit()
            self.customer = {d: c.id for d, c in rows.items()}
        self.sid, self.h = sid, {"Cookie": f"session_id={sid}", "X-CSRF-Token": "rt15"}
        drafts = {d["trailer_type_id"]: Draft(d["draft"]) for d in prod["drafts"]}
        self.saved: dict[int, dict] = {}
        with engine.connect() as conn, Session(bind=conn) as s:
            probe = opening_probe(s, drafts)
            for b in plan["bodies"]:
                for door in ("drd", "srd"):
                    p, _u, _n = probe.build_payload(scenario(b["id"], door, golden, probe))
                    p = {**p, "profit_margin": 5, "ratio_value": 0.55, "ratio_label": "55%", "override_reasons": {}}
                    r = self.http.post("/api/approve", json={**p, "customer_id": self.customer[door], "ui_snapshot": {}}, headers=self.h)
                    if r.status_code != 200:
                        stop(f"PROOF FAILED: saving {b['name']} {door}: {r.status_code} {r.text[:300]}")
                    rid = r.json()["record_id"]
                    self.saved[rid] = {"body": b["name"], "door": door, "payload": p, "stored": self.stored(rid)}

        lines = [{"kind": "stock", "key": "s1", "material_id": RETIRED, "qty": 2, "notes": None, "origin": None, "excluded": False}]
        self.repair = {"is_repair": True, "trailer_type_id": None, "repair_type": "RT15 PROOF", "repair_scope": None,
                       "repair_lines": lines, "profit_margin": 5, "ratio_value": 0.55, "ratio_label": "55%", "discount_kind": None,
                       "discount_input": None, "repair_vehicle": None, "dimensions": {}, "customer_id": self.customer["drd"]}
        r = self.http.post("/api/approve", json=self.repair, headers=self.h)
        if r.status_code != 200:
            stop(f"PROOF FAILED: saving the repair: {r.status_code} {r.text[:300]}")
        self.repair_id = r.json()["record_id"]
        self.repair_stored = self.stored(self.repair_id)

    def repair_kept(self) -> bool:
        """The saved repair on the retired record, re-opened: the stored copy untouched, the line at its saved price."""
        r = self.http.post("/api/calculate", json={**self.repair, "frozen_record_id": self.repair_id}, headers=self.h)
        was = json.loads(self.repair_stored)
        price = lambda d: [(i["material"], i["unit_price"], i["line_cost"]) for i in d["items"]]  # noqa: E731
        return (r.status_code == 200 and self.stored(self.repair_id) == self.repair_stored and price(r.json()) == price(was)
                and r.json()["grand_total"] == was["grand_total"])

    def stored(self, rid: int) -> str:
        from app.database import CalculationRecord, SessionLocal
        with SessionLocal() as db:
            return db.get(CalculationRecord, rid).result_json

    def check(self) -> tuple[int, int, list[str]]:
        """(quotes, lines compared, what differs)"""
        bad, lines = [], 0
        for rid, q in self.saved.items():
            who = f"{q['body']} {q['door']}"
            if self.stored(rid) != q["stored"]:
                bad.append(f"{who}: the stored copy changed")
            g = self.http.get(f"/api/calculations/{rid}", headers=self.h).json()
            if not g.get("frozen_capable"):
                bad.append(f"{who}: opens read-only ({g.get('frozen_reason')})")
            was = json.loads(q["stored"])
            p = q["payload"]
            r = self.http.post("/api/calculate", headers=self.h, json={
                "frozen_record_id": rid, "trailer_type_id": p["trailer_type_id"], "dimensions": p["dimensions"],
                "profit_margin": 5, "overrides": {}, "override_reasons": {}, "user_excluded_bom_ids": [],
                "optional_sections_enabled": [], "ratio_value": 0.55, "ratio_label": "55%"})
            now = r.json() if r.status_code == 200 else {}
            if len(now.get("items") or []) != len(was["items"]):
                bad.append(f"{who}: {r.status_code}, {len(now.get('items') or [])} lines, saved {len(was['items'])}")
                continue
            for a, b in zip(now["items"], was["items"]):
                lines += 1
                if (a["bom_id"], a["material"], a["category"]) != (b["bom_id"], b["material"], b["category"]) or any(
                        abs(float(a[k] or 0) - float(b[k] or 0)) > 0.005 for k in ("quantity", "unit_price", "line_cost")):
                    bad.append(f"{who}: line {b['bom_id']} {b['material']}: {b['line_cost']} -> {a['line_cost']}")
            for k in ("grand_total", "profit_amount", "selling_price", "net_total"):
                if abs(now[k] - was[k]) > 0.005:
                    bad.append(f"{who}: {k} {was[k]} -> {now[k]}")
        return len(self.saved), lines, bad

    def today(self, touched: set[int]) -> tuple[int, list[str]]:
        """'Update to today's prices' on every quote: only the manifest's lines move, and there is something to show."""
        bad, moved = [], 0
        for rid, q in self.saved.items():
            r = self.http.post(f"/api/calculations/{rid}/reprice-preview", json=q["payload"], headers=self.h)
            if r.status_code != 200:
                bad.append(f"{q['body']} {q['door']}: {r.status_code} {r.text[:200]}")
                continue
            ids = {ln["bom_id"] for ln in r.json()["comparison"]["lines"]}
            moved += len(ids)
            if not ids <= touched:
                bad.append(f"{q['body']} {q['door']}: lines outside the change moved: {sorted(ids - touched)}")
        return moved, bad

    def close(self) -> None:
        from app.database import CalculationRecord, Customer, SessionLocal, UserSession
        with SessionLocal() as db:
            for rid in [*self.saved, self.repair_id]:
                db.delete(db.get(CalculationRecord, rid))
            db.flush()
            for cid in self.customer.values():
                db.delete(db.get(Customer, cid))
            db.query(UserSession).filter_by(id=self.sid).delete()
            db.commit()
        self.http.__exit__(None, None, None)


def costs(engine, plan: dict, golden: dict) -> dict:
    from sqlalchemy import text
    with engine.connect() as conn:
        drafts = {t: Draft(json.loads(p)) for t, p in conn.execute(text("select trailer_type_id, payload from configurator_drafts"))}
        bodies = {**plan, "bodies": [b for b in plan["bodies"] if b["id"] in drafts]}      # Manni: no draft in the read
        return cost_all(conn, bodies, drafts, golden)


def controls(engine, manifest: Path, out: Path, before: dict) -> None:
    from sqlalchemy import text
    text0 = manifest.read_text(encoding="utf-8")
    with engine.connect() as c:
        one = lambda q: c.execute(text(q)).scalar()  # noqa: E731
        draft = one("select payload from configurator_drafts where trailer_type_id = 17")
    wrong = out / "manifest_wrong.yaml"
    a = '"price_per_unit": 375.84, "is_active": true}'
    if text0.count(a) != 1:
        stop("PROOF FAILED: the wrong-value control needs the 21 mm record's price in the manifest")
    again = json.loads(draft)
    again["nodes"]["20"]["flagValue"] = 1 - int(again["nodes"]["20"].get("flagValue") or 0)
    cases = [("a wrong current value in the manifest (21 mm at 375.85, prod holds 375.84)", None, None,
              text0.replace(a, a.replace("375.84", "375.85")), "GUARD"),
             ("one line given its own price since the read (line 2483 at R 267.80)",
              "update bill_of_materials set unit_price_override = 267.80 where id = 2483",
              "update bill_of_materials set unit_price_override = null where id = 2483", text0, "bom 2483: GUARD"),
             ("the Ice cream Medium draft saved again since the read", ("draft", json.dumps(again)), ("draft", draft), text0,
              "the draft was saved since the manifest was made"),
             ("another body's line put on the 21 mm FINN record",
              "update bill_of_materials set material_id = 1016 where id = 298",
              "update bill_of_materials set material_id = 279 where id = 298", text0, "are on this record: [298]")]

    def run(change):
        if change is None:
            return
        with engine.begin() as c:
            if isinstance(change, tuple):
                c.execute(text("update configurator_drafts set payload = :p where trailer_type_id = 17"), {"p": change[1]})
            else:
                c.execute(text(change))
    for what, change, undo, body, reason in cases:
        wrong.write_text(body, encoding="utf-8", newline="\n")
        run(change)
        with engine.connect() as c:
            there = prints(c)
        rc, said = tool("--manifest", str(wrong), "--apply", "--out-dir", str(out / "journals"))
        with engine.connect() as c:
            same = prints(c) == there
        run(undo)
        need(rc == 2 and reason in said and "Nothing written" in said and same,
             f"control: {what}: the whole apply refused (exit {rc}), nothing written")
    wrong.unlink()
    with engine.connect() as c:
        need(prints(c) == before, "the mirror is as it was after the four controls")


def main(argv: list[str]) -> int:
    import logging
    logging.disable(logging.INFO)
    folder, out = Path(argv[0]), Path(argv[1])
    if not os.environ.get("DATABASE_URL", "").rstrip("/").endswith("/icb_prodmirror"):
        stop("DATABASE_URL must be the local icb_prodmirror")
    (out / "journals").mkdir(parents=True, exist_ok=True)
    from app.database import engine
    from tools.costing_audit.mes_snapshot import check_fidelity, load_snapshot
    prod = json.loads((folder / "rt15_prod.json").read_text(encoding="utf-8"))
    SNAPSHOT_BODIES[:] = json.loads((folder / "all.json").read_text(encoding="utf-8"))["trailer_ids"]
    listed = {(r["id"], d): r[d] for r in json.loads((folder / "impact.json").read_text(encoding="utf-8"))["impact"]
              for d in ("drd", "srd")}
    quiet = lambda *_: None  # noqa: E731
    say("1. the mirror")
    with engine.begin() as conn:
        unseed(conn, prod)
    load_snapshot(folder / "all.json", allow_non_test_db=True, log=quiet)
    wrong = check_fidelity(folder / "all.json", log=quiet)
    if wrong:
        stop(f"PROOF FAILED: the mirror is not prod's snapshot: {wrong[:3]}")
    with engine.begin() as conn:
        seed(conn, folder, prod)
    golden = goldens()
    today = costs(engine, build(prod), golden)
    need(all(cents(v.grand_total) == listed[k]["before"] for k, v in today.items()),
         f"the 14 bodies cost today what the list says they cost today ({len(today)} costings, to the cent)")
    say("2. quotes saved before the change")
    quotes = Quotes(prod, build(prod), golden)
    n, lines, bad = quotes.check()
    need(not bad, f"{n} quotes saved through the app and re-opened: {lines} lines and every total to the cent")
    hits, bad = quotes.today(set())
    need(not bad and hits == 0, "'Update to today's prices' before the change: no line moves on any of them")
    need(quotes.repair_kept(), "a repair saved on record 957 (18 MM PF PLYWOOD, to be retired)")
    if argv[2:] == ["seed"]:
        return 0
    with engine.connect() as conn:
        before = prints(conn)
    import yaml
    signed = yaml.safe_load((AUDIT / "answers.yaml").read_text(encoding="utf-8"))
    say("3. the manifest Burt signed: " + ", ".join(f"{k}={v}" for k, v in signed.items()))
    if any(v is None for k, v in signed.items() if k != Q[4]):
        stop("PROOF FAILED: answers.yaml still has a question without Burt's answer")
    files = {"signed": out / "manifest_signed.yaml"}
    files["signed"].write_text(render(trim(prod), signed), encoding="utf-8", newline="\n")
    committed = (AUDIT / "manifest_finn.yaml").read_bytes().replace(b"\r\n", b"\n")
    need(files["signed"].read_bytes() == committed, "made again from the prod read and his answers, it is the committed "
         f"manifest_finn.yaml byte for byte (sha256 {hashlib.sha256(committed).hexdigest()[:12]})")
    say("4. negative controls on it")
    controls(engine, files["signed"], out, before)
    try:
        for k, (name, ans) in enumerate({"signed": signed}.items(), 5):
            plan = build(prod, ans)
            say(f"{k}. {name.replace('_', ' ')}: {len(plan['changes'])} lines")
            rc, said = tool("--manifest", str(files[name]))
            (out / f"{name}_dryrun.txt").write_text(said, encoding="utf-8", newline="\n")
            counts = [ln for ln in said.splitlines() if ln.endswith("already applied.")]
            need(rc == 0 and "DRY RUN" in said and all(", 0 already applied." in c for c in counts), "dry-run: " + " ".join(counts))
            rc, said = tool("--manifest", str(files[name]), "--apply", "--out-dir", str(out / "journals"))
            need(rc == 0 and "APPLIED" in said, "apply: " + next((ln for ln in said.splitlines() if ln.startswith("APPLIED")),
                                                                said[-400:]).split(" Journal:")[0])
            journal = said.split("Journal: ")[1].splitlines()[0].strip()
            rc, said = tool("--manifest", str(files[name]))
            need(rc == 0 and "nothing to apply." in said and all(ln.startswith(("0 ", "materials: 0", "removed lines: 0",
                 "draft edits: 0")) for ln in said.splitlines() if ln.endswith("already applied.")), "second dry-run: nothing left to apply")
            with engine.connect() as conn:
                there = prints(conn)
            journals = sorted((out / "journals").glob("*"))
            rc, said = tool("--manifest", str(files[name]), "--apply", "--out-dir", str(out / "journals"))
            with engine.connect() as conn:
                still = prints(conn) == there
            need(rc == 0 and "nothing to apply." in said and "APPLIED" not in said and still
                 and sorted((out / "journals").glob("*")) == journals,
                 "second apply: 'nothing to apply.', exit 0, no journal, every table byte for byte as after the first")
            after = costs(engine, plan, golden)
            moved = {}
            for key, v in after.items():
                want = listed[key]["after"]
                if key[0] in (19, 25) and not plan["answers"][Q[0]]:
                    want = listed[key]["before"]                       # held at today's price
                if cents(v.grand_total) != want:
                    moved[key] = cents(v.grand_total - want)
            down = ({(34, "drd"), (34, "srd")} if plan["answers"][Q[1]] else set()) | (
                {(24, "drd"), (37, "drd")} if plan["answers"][Q[2]] else set())      # Burt's yes to 2 and to 3
            need(set(moved) == down and all(x < 0 for x in moved.values()),
                 f"the engine: all {len(after)} costings to the cent as the list shows"
                 + ("" if plan["answers"][Q[0]] else ", the two 2.3 m bodies as today (question 1 not answered)")
                 + (", except where Burt let the price come down: " + ", ".join(f"{b}/{d} {x:+.2f}" for (b, d), x in
                                                                               sorted(moved.items())) if down else ""))
            say("     body                      door  today R      the list R   now R        vs today    vs the list")
            names = {b["id"]: b["name"] for b in plan["bodies"]}
            for key in sorted(after, key=lambda x: ([b["id"] for b in plan["bodies"]].index(x[0]), x[1])):
                was, lst, now = listed[key]["before"], listed[key]["after"], cents(after[key].grand_total)
                say(f"     {names[key[0]][:25]:<25} {key[1]:<4} {was:>12,.2f} {lst:>12,.2f} {now:>12,.2f} "
                    f"{now - was:>+11,.2f} {now - lst:>+11,.2f}")
            boards = {k: [ln.desc for ln in v.lines if not ln.excluded and ln.section == "FLOOR" and ln.qty and "PLY" in ln.desc.upper()]
                      for k, v in after.items()}
            need(all(b == [f"{next(x for x in plan['bodies'] if x['id'] == t)['floor_mm']}MM FINN PLYWOOD"]
                     for (t, _d), b in boards.items()), "one floor board on every costing, the one on the list")
            n, lines, bad = quotes.check()
            need(not bad, f"{n} saved quotes re-opened after the apply: {lines} lines and every total as saved"
                 + (f"; FIRST: {bad[0]}" if bad else ""))
            need(quotes.repair_kept(), "a saved repair on a record that is now retired re-opens at its saved price")
            hits, bad = quotes.today({r["bom_id"] for r in plan["changes"]})
            need(not bad and hits > 0, f"'Update to today's prices' on those quotes: {hits} lines move, all on the list"
                 + (f"; FIRST: {bad[0]}" if bad else ""))
            rc, said = tool("--revert", journal, "--out-dir", str(out / "journals"))
            need(rc == 0 and "REVERTED" in said, "revert: " + next((ln for ln in said.splitlines() if ln.startswith("REVERTED")),
                                                                  said[-400:]).split(" Record:")[0].split(": ", 1)[-1])
            with engine.connect() as conn:
                now = prints(conn)
            need(now == before, f"after the revert all {len(TABLES)} tables are byte for byte as before")
    finally:
        quotes.close()
    say("the tables (before = after every revert):")
    for t, v in before.items():
        say(f"  {t}: {v}")
    say("PROVEN: " + ", ".join(f"manifest {n} sha256 {hashlib.sha256(f.read_bytes()).hexdigest()[:12]}" for n, f in files.items()))
    (out / "MIRROR_PROOF.txt").write_text("\n".join(LOG) + "\n", encoding="utf-8", newline="\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
