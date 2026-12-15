"""RT15 sims: a stand-in for psycopg that answers EXACTLY the reads rt15_plywood.py sends, from $SIMSTATE/fixture.json.
An unknown SQL, or any statement that is not a read, is a loud failure. Never a network call."""
import json
import os
import re


class _Cur:
    def __init__(self, names, rows):
        self.description = [(n,) for n in names]
        self._rows = rows

    def fetchone(self):
        return self._rows[0]

    def fetchall(self):
        return self._rows


class _Conn:
    def __init__(self, url, options):
        assert "icb_platform" in url, url.split("@")[-1]
        self.ro = "default_transaction_read_only=on" in (options or "")
        self.f = json.load(open(os.path.join(os.environ["SIMSTATE"], "fixture.json"), encoding="utf-8"))

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def rollback(self):
        pass

    def _table(self, sql, name):
        cols = [c.strip().split(" AS ")[-1].split(".")[-1].strip('"') for c in
                re.match(r"\s*SELECT (.*?) FROM", sql, re.S).group(1).split(",")]
        return _Cur(cols, [tuple(r.get(c) for c in cols) for r in self.f[name]])

    def execute(self, sql, params=()):
        s = " ".join(sql.split())
        if s == "show transaction_read_only":
            return _Cur(["transaction_read_only"], [("on" if self.ro else "off",)])
        if s == "select current_database()":
            return _Cur(["current_database"], [("icb_platform",)])
        if s == "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ":
            return _Cur([], [])
        assert s.upper().startswith("SELECT "), f"psycopg stub: not a read: {s[:80]}"
        if "FROM pg_constraint" in s:
            return _Cur(["s", "t", "c", "target"],
                        [("icb_costings", "bill_of_materials", "material_id", "icb_costings.materials"),
                         ("icb_costings", "repair_template_lines", "material_id", "icb_costings.materials")])
        if "FROM information_schema.columns" in s:
            return _Cur(["s", "t", "c", "target"],
                        [("icb_costings", "bom_snapshot_items", "bom_id", "icb_costings.bill_of_materials")])
        if "count(*) AS n FROM" in s:
            return _Cur(["id", "n"], [(1, 2)])
        for frag, name in (("FROM icb_costings.trailer_types WHERE", "bodies"), ("FROM icb_costings.materials m", "materials"),
                           ("FROM icb_costings.bill_of_materials b", "lines"),
                           ("FROM icb_costings.configurator_drafts", "drafts"),
                           ("FROM icb_costings.price_history h", "price_history"),
                           ("FROM icb_costings.bom_override_history h", "own_history"),
                           ("FROM icb_costings.calculations c", "calculations")):
            if frag in s:
                return self._table(s, name)
        raise AssertionError(f"psycopg stub: unknown SQL: {s[:120]}")


def connect(url, options=None, **kw):
    return _Conn(url, options)
