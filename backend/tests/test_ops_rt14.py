"""RT14 — the v1.64.0 release kit (ops/prod-release-v1.64.0), the shared All kit's RT14 changes (ops/prod-rt2) and
Michael's paste blocks. Each test carries its negative control (F6): the same check pointed at a known-bad input must
fail.

  1. The All gate (rt2_all_gate.py; RT12_RULING_3, RT14_DISPATCH default 2): the All after = the All before, cell for
     cell. #238 re-dated the prod list (review_by 2026-11-30 -> 2027-02-28), and since 1 Dec every cell those entries
     cover reads EXPIRED on prod; after the deploy they read ACCEPTED. That is the ONE change allowed: the cells are
     made by the audit's own compare (compare_scenario + _mark) under both lists, written as the CLI writes them, and
     the gate passes them (NC: a cent's move, an entry changed beyond its date, a renewal to another date, a cell
     still EXPIRED after, a cell missing after — each is named and exits 1).
  2. The page run must have started after the moment that matters (RT12's queued finding 1): rt2_all_compare names it
     ("the window's copy" / "this deploy's restart"); rt2_all.sh post refuses to run before the deploy (no restart
     mark: STOP [ORDER]) and runs the gate itself.
  3. The last line is on the screen before the line returns (RT12's queued finding 2): release.sh and rt2_all.sh close
     their output and wait for the run.log tee before exiting — run with a slow tee, the ######## line comes before
     the caller's next line (NC: a plain exit loses that order).
  4. The stager: #238's change to the prod list must be review_by dates only, one old date -> one new, forward (NC:
     another field, two dates, backwards); only this release PR's files may change after the base tip e53aef8, so
     RT13 Phase 2 cannot ride along (NC: a Phase 2 file is named and STOPs); no dependency manifest (fact 1).
  5. The window lines (RT8 / RT9 / RT10 lessons, as RT12): files run by path, no inline script, no scp -q, ASCII, RT14's
     names only; the cleanup's exact names.
  6. The runbook's paste blocks: ASCII, no placeholder, staged paths, the first and last lines the .ps1 really print;
     the view-only acceptance's own line, the prod URLs (NC: a placeholder / an unknown step).
  7. The window's evidence (11 Dec 2026, RT14_RULING_1 Q1): re-read from the committed CSV reports, the All after =
     the All before but for the one allowed change — 2 802 cells the same, 134 EXPIRED -> ACCEPTED with every other
     column equal; the All after is byte-identical to RT12's 18 Nov reports; the OUTCOME records it, and every run.log
     ends with its ######## line (NC: a cent, a cell still EXPIRED, a new acceptance, a missing cell; the All before
     against 18 Nov; the runbook as committed before the window).
Bash parts run the real kit code in Git Bash (skipped where there is no bash).
"""
from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import sys
from datetime import date
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from test_ops_rt6 import needs_bash, posix, run, stub  # noqa: E402,F401  (shared bash helpers)
from tools.costing_audit.accepted import Accepted  # noqa: E402
from tools.costing_audit.compare import compare_scenario  # noqa: E402
from tests.costing_audit.test_compare import _golden, _gsec, _line, _mes, _ml  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / "ops" / "prod-release-v1.64.0"
RELEASE = KIT / "release.sh"
MKSTAGE = KIT / "mkstage.sh"
WINDOW = KIT / "window"
LOCAL = KIT / "local"
RT2 = ROOT / "ops" / "prod-rt2"
RUNBOOK = ROOT / "docs" / "runbooks" / "prod-deploy-v1.64.0.md"
FROM, TO = "2026-11-30", "2027-02-28"
TODAY = date(2026, 12, 10)                  # the day RT14 was dispatched: after FROM, before TO


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


GATE = _load("rt2_all_gate", RT2 / "rt2_all_gate.py")
COMPARE = _load("rt2_all_compare", RT2 / "rt2_all_compare.py")


# ── 1. the All gate, on cells the audit's own compare makes ─────────────────
SEC = "DRD DOOR FITTINGS"
KEY = f"t~as_sheet | {SEC}"


def _cells(review_by: str, *, hinges: float = 4.0, reason: str = "E-03") -> list[dict]:
    """FREEZER MEDIUM's E-03 shape (RT7's pin test): Burt's sheet has 6 hinges, the MES 4 (-R293.46), pinned. The
    cells are made by compare_scenario as the CLI makes them, then written and read back as JSON (the report)."""
    g = _golden({SEC: _gsec([_line("CSLB HINGES", 6.0, 146.73), _line("RIVETS", 10.0, 1.0)])})
    m = _mes({SEC: [_ml(SEC, "CSLB HINGES", hinges, 146.73), _ml(SEC, "RIVETS", 10.0, 1.0)]})
    ent = Accepted(body="*", section=SEC, variant="*", reason=reason, owner="BA",
                   review_by=date.fromisoformat(review_by), index=0, cause="CSLB HINGES", amounts={KEY: -293.46},
                   mechanism="mes_updated_ahead_of_burt", refs=["E-03"])
    cells = compare_scenario(g, m, tolerance_pct=1.0, accepted=[ent], today=TODAY)
    return json.loads(json.dumps([c.to_dict() for c in cells], default=str))


def _write(d: Path, cells: list[dict]) -> Path:
    d.mkdir(parents=True, exist_ok=True)
    for p in GATE.PACKS:     # the scenario in freezers; the other packs read empty
        (d / f"prod_{p}.json").write_text(json.dumps({"cells": cells if p == "freezers" else []}), encoding="utf-8")
    return d


def _gate(tmp_path: Path, before: list[dict], after: list[dict], capsys) -> tuple[int, str]:
    rc = GATE.main(str(_write(tmp_path / "pre", before)), str(_write(tmp_path / "post", after)), FROM, TO)
    return rc, capsys.readouterr().out


def test_the_audit_reads_expired_under_the_old_list_and_accepted_under_the_new():
    old = {c["section_mes"]: c for c in _cells(FROM)}[SEC]
    new = {c["section_mes"]: c for c in _cells(TO)}[SEC]
    assert old["status"] == "EXPIRED" and old["reason"] == f"accepted entry 0 review_by {FROM} has passed"
    assert new["status"] == "ACCEPTED" and new["accepted"]["review_by"] == TO
    assert old["accepted"]["review_by"] == FROM and old["accepted"]["pinned"] == new["accepted"]["pinned"] == -293.46


def test_the_gate_passes_the_renewal_and_nothing_else_moved(tmp_path, capsys):
    rc, out = _gate(tmp_path, _cells(FROM), _cells(TO), capsys)
    n = len(_cells(FROM))
    assert rc == 0, out
    assert f"cells: before {n}, after {n}; the same {n - 1}, renewed 1 (review_by {FROM} -> {TO} only), moved 0" in out
    assert "EXPIRED after 0" in out and "BEFORE_EQUALS_AFTER: yes" in out
    # the same list on both sides (the gate run twice before the deploy): all the same, but EXPIRED after -> no
    rc, out = _gate(tmp_path / "x", _cells(TO), _cells(TO), capsys)
    assert rc == 0 and "renewed 0" in out and f"the same {n}," in out


def test_negative_controls_a_cent_a_changed_entry_another_date_still_expired_a_missing_cell(tmp_path, capsys):
    # the MES moved (a hinge less: the pin no longer holds, the cell is a FLAG)
    rc, out = _gate(tmp_path / "a", _cells(FROM), _cells(TO, hinges=3.0), capsys)
    assert rc == 1 and f"MOVED freezers | t~as_sheet | {SEC}" in out and "BEFORE_EQUALS_AFTER: no" in out
    # one cent on the MES total, everything else equal
    after = _cells(TO)
    cell = next(c for c in after if c["section_mes"] == SEC)
    cell["mes_total"] = round(cell["mes_total"] + 0.01, 2)
    rc, out = _gate(tmp_path / "b", _cells(FROM), after, capsys)
    assert rc == 1 and "MOVED freezers" in out
    # the entry changed beyond its date (its reason): not #238's re-dating
    rc, out = _gate(tmp_path / "c", _cells(FROM), _cells(TO, reason="E-03 re-worded"), capsys)
    assert rc == 1 and f"review_by ['{FROM}'] -> ['{TO}'], its other fields changed" in out
    # renewed to another date than the stager derived
    rc, out = _gate(tmp_path / "d", _cells(FROM), _cells("2027-03-31"), capsys)
    assert rc == 1 and f"review_by ['{FROM}'] -> ['2027-03-31'], its other fields the same" in out
    # not renewed at all: still EXPIRED after the deploy
    rc, out = _gate(tmp_path / "e", _cells(FROM), _cells(FROM), capsys)
    assert rc == 1 and f"STILL EXPIRED freezers | t~as_sheet | {SEC}" in out and "EXPIRED after 1" in out
    # a cell gone after
    rc, out = _gate(tmp_path / "f", _cells(FROM), [c for c in _cells(TO) if c["section_mes"] != SEC], capsys)
    assert rc == 1 and f"ONLY before freezers | t~as_sheet | {SEC}" in out
    # a pack's report missing: exit 2, never a pass
    (tmp_path / "g" / "pre").mkdir(parents=True)
    rc = GATE.main(str(tmp_path / "g" / "pre"), str(tmp_path / "g" / "pre"), FROM, TO)
    assert rc == 2 and "cannot be read" in capsys.readouterr().out


# ── 2. the page run's moment; the All after's order ─────────────────────────
def test_the_page_run_must_start_after_the_named_moment():
    t = 1_797_000_000.0
    why = COMPARE.page_run_problem(5, 45, t - 60, t, "this deploy's restart")
    assert why and why.startswith("the newest page run started before this deploy's restart (")
    assert COMPARE.page_run_problem(5, 45, t + 60, t, "this deploy's restart") is None
    # NC / compatibility: RT2's callers pass no moment and keep their words
    assert "before the last data change" in COMPARE.page_run_problem(5, 45, t - 60, t)


def test_the_all_after_needs_the_restart_mark_and_runs_the_gate_itself():
    sh = (RT2 / "rt2_all.sh").read_text(encoding="utf-8")
    assert 'stop ORDER "no restart mark ($MARK_FILE): the deploy has not run on this boot' in sh
    assert '"$PY" "$BASE/rt2_all_gate.py" "$PRE/reports" "$OUT/reports" "$REVIEW_BY_FROM" "$REVIEW_BY_TO"' in sh
    assert "stop BEFORE_AFTER" in sh and "######## DONE ($LABEL): PAGE = CLI, and the All after = the All before" in sh
    rel = RELEASE.read_text(encoding="utf-8")
    assert re.search(r"^RESTART_MARK=\$BASE/\.deploy_restart_epoch", rel, re.M)
    st = (KIT / "mkstage_window.sh").read_text(encoding="utf-8")
    assert "AFTER_MARK=/tmp/icb-release-v1.64.0/.deploy_restart_epoch" in st and "PRE_MARK=/tmp/icb-rt2-all/.staged_at" in st
    # RT7's guard line stays for the RT7 stagings (test_ops_rt7 SHARED_KITS), and RT14's lane line is added
    for k in (RT2 / "rt2_all.sh", RT2 / "rt2_doors.sh"):
        t = k.read_text(encoding="utf-8")
        assert 'if [ "${REBOOT_GUARD:-}" = 1 ]; then KIT_DIR=$BASE; ICB_LANE=RT7; fi' in t
        assert 'if [ -n "${LANE:-}" ]; then ICB_LANE=$LANE; fi' in t


# ── 3. the last line before the line returns ────────────────────────────────
def _finish(path: Path) -> str:
    m = re.search(r"^finish\(\) \{[^\n]*\}$|^finish\(\) \{.*?^\}$", path.read_text(encoding="utf-8"), re.S | re.M)
    assert m, f"no finish() in {path.name}"
    return m.group(0)


def _tee_order(tmp_path: Path, tail: str, ending: str) -> str:
    """A kit's shape: stdout and stderr through `tee -a run.log`, a last ######## line, then `ending`. The tee is slow
    (it holds its input until the input closes, then writes a second later), as tee under `ssh -t` could be."""
    b = tmp_path / "bin"
    b.mkdir(exist_ok=True)
    stub(b, "tee", 'buf=$(cat); sleep 1; printf "%s\\n" "$buf" | /usr/bin/tee "$@"')
    k = tmp_path / "kit.sh"
    k.write_text(f'OUT="$1"\nexec > >(tee -a "$OUT/run.log") 2>&1\nTEE_PID=$!\n{tail}\n'
                 f'echo "######## DONE (the last line)"\n{ending}\n', encoding="utf-8", newline="\n")
    r = run(f'bash "{posix(k)}" "{posix(tmp_path)}"; echo "-> exit $?"', path_dir=b)
    return r.stdout


@needs_bash
@pytest.mark.parametrize("kit", [RELEASE, RT2 / "rt2_all.sh"], ids=["release.sh", "rt2_all.sh"])
def test_the_kits_wait_for_their_tee_so_the_last_line_comes_first(tmp_path, kit):
    out = _tee_order(tmp_path, _finish(kit), "finish 0")
    assert "######## DONE (the last line)\n-> exit 0" in out, out
    assert (tmp_path / "run.log").read_text(encoding="utf-8").strip().endswith("######## DONE (the last line)")


@needs_bash
def test_negative_control_a_plain_exit_returns_before_the_last_line(tmp_path):
    out = _tee_order(tmp_path, "", "exit 0")
    assert out.index("-> exit 0") < out.index("######## DONE (the last line)"), out


def test_every_exit_after_the_tee_goes_through_finish():
    for k in (RELEASE, RT2 / "rt2_all.sh"):
        text = k.read_text(encoding="utf-8")
        after = text[text.index('exec > >(tee -a "$OUT/run.log") 2>&1'):]
        assert after.splitlines()[1] == "TEE_PID=$!", k.name
        code = [ln for ln in after.splitlines() if not ln.lstrip().startswith("#")]
        bare = [ln for ln in code if re.search(r"(^\s*|[;&|{]\s*)exit\b", ln) and not ln.startswith("finish() {")]
        assert bare == [], (k.name, bare)


# ── 4. the stager ────────────────────────────────────────────────────────────
def _func(name: str) -> str:
    m = re.search(rf"^{name}\(\) \{{.*?^\}}$", MKSTAGE.read_text(encoding="utf-8"), re.S | re.M)
    assert m, name
    return m.group(0)


LIST_OLD = "".join(f"- body: '*'\n  section: S{i}\n  reason: r{i}\n  review_by: '{FROM}'\n" for i in range(3))


def _git_two(tmp_path: Path, path: str, a: str, b: str, extra: dict[str, str] | None = None) -> str:
    """A scratch git repo: commit A holds `path` = a; commit B holds `path` = b and the `extra` files. Returns the bash
    prelude that enters the repo and names the two commits $A and $B."""
    d = tmp_path / "repo"
    d.mkdir()
    git = ["git", "-C", str(d), "-c", "user.email=t@x", "-c", "user.name=t", "-c", "core.autocrlf=false"]

    def commit(files: dict[str, str]) -> str:
        for p, body in files.items():
            (d / p).parent.mkdir(parents=True, exist_ok=True)
            (d / p).write_text(body, encoding="utf-8", newline="\n")
        subprocess.run(git + ["add", "-A"], check=True, capture_output=True)
        subprocess.run(git + ["commit", "-qm", "c"], check=True, capture_output=True)
        return subprocess.run(git + ["rev-parse", "HEAD"], check=True, capture_output=True, text=True).stdout.strip()

    subprocess.run(["git", "init", "-q", str(d)], check=True, capture_output=True)
    sa = commit({path: a})
    sb = commit({path: b, **(extra or {})})
    return f'cd "{posix(d)}" && A={sa} && B={sb} && '


@needs_bash
def test_the_list_renewal_is_review_by_dates_only_one_for_one_and_forward(tmp_path):
    lf = "backend/tests/costing_audit/accepted_differences.prod.yaml"
    pre = _git_two(tmp_path, lf, LIST_OLD, LIST_OLD.replace(FROM, TO))
    r = run(pre + f'LISTF={lf}; {_func("list_renewal")}\nlist_renewal "$A" "$B"')
    assert r.stdout.strip() == f"{FROM} {TO} 3", r.stdout + r.stderr


@needs_bash
@pytest.mark.parametrize("change, why", [
    (lambda s: s.replace(FROM, TO).replace("reason: r1", "reason: r1 changed"), "changes more than review_by dates"),
    (lambda s: s.replace(f"S0\n  reason: r0\n  review_by: '{FROM}'", f"S0\n  reason: r0\n  review_by: '2027-03-31'")
     .replace(FROM, TO), "not one old date -> one new date"),
    (lambda s: s.replace(FROM, "2026-10-31"), "move backwards"),
], ids=["another-field", "two-dates", "backwards"])
def test_negative_controls_the_list_renewal_stops(tmp_path, change, why):
    lf = "backend/tests/costing_audit/accepted_differences.prod.yaml"
    pre = _git_two(tmp_path, lf, LIST_OLD, change(LIST_OLD))
    r = run(pre + f'LISTF={lf}; {_func("list_renewal")}\nlist_renewal "$A" "$B"')
    assert r.stdout.startswith("STOP ") and why in r.stdout, r.stdout + r.stderr


def _range_guard(base_var: str) -> str:
    text = MKSTAGE.read_text(encoding="utf-8")
    a = text.index("BASE_TIP=e53aef8")
    b = text.index("\n", text.index('[ -z "$EXTRA" ]'))
    block = text[a:b]
    assert block.startswith("BASE_TIP=e53aef8b6906fa01655492fdde4035c549773adc\n")
    return block.replace("BASE_TIP=e53aef8b6906fa01655492fdde4035c549773adc", f'BASE_TIP="${base_var}"', 1)


@needs_bash
def test_only_this_release_prs_files_may_follow_the_base_tip(tmp_path):
    pre = _git_two(tmp_path, "backend/VERSION", "v1.63.0\n", "v1.64.0\n",
                   {"CHANGELOG.md": "x\n", "ops/prod-release-v1.64.0/release.sh": "x\n", "ops/prod-rt2/rt2_all_gate.py": "x\n",
                    "docs/runbooks/prod-deploy-v1.64.0.md": "x\n", "backend/tests/test_ops_rt14.py": "x\n"})
    r = run(pre + f'TARGET=$B\n{_range_guard("A")}\necho "rc=$? passed"')
    assert "passed" in r.stdout and "STOP" not in r.stdout, r.stdout + r.stderr


@needs_bash
def test_negative_control_an_rt13_phase_2_file_after_the_base_tip_stops(tmp_path):
    pre = _git_two(tmp_path, "backend/VERSION", "v1.63.0\n", "v1.64.0\n",
                   {"backend/app/static/js/calculator.js": "phase 2\n", "CHANGELOG.md": "x\n"})
    r = run(pre + f'TARGET=$B\n{_range_guard("A")}\necho "rc=$? passed"')
    assert "STOP: files beyond this release PR changed after" in r.stdout and "backend/app/static/js/calculator.js" in r.stdout
    assert "passed" not in r.stdout


def test_the_stager_refuses_a_dependency_change_and_records_none():
    st = MKSTAGE.read_text(encoding="utf-8")
    assert "STOP: dependency manifests changed in the range" in st and re.search(r"^N_DEPS=0$", st, re.M)
    assert "N_DEPS=$N_DEPS" in st
    rel = RELEASE.read_text(encoding="utf-8")
    assert "N_DEPS" in rel and "dependency manifests changed" in rel


def test_the_committed_prod_list_is_renewed_to_the_date_the_kit_expects():
    lst = (ROOT / "backend" / "tests" / "costing_audit" / "accepted_differences.prod.yaml").read_text(encoding="utf-8")
    dates = re.findall(r"^  review_by: '([0-9-]+)'$", lst, re.M)
    # every entry carries the renewed date (RT14: 7 entries; RT15's close pruned 3 and added the 2 FINN entries)
    assert len(dates) == len(re.findall(r"^- body:", lst, re.M)) and set(dates) == {TO}
    assert (ROOT / "backend" / "VERSION").read_text(encoding="utf-8").strip() == "v1.64.0"
    log = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    top = log[log.index("\n## ") + 1:]
    assert top.startswith("## v1.64.0") and "?v=193" in top.split("\n## ")[0] and "?v=129" in top.split("\n## ")[0]


# ── 5. the window lines ─────────────────────────────────────────────────────
_CALL = re.compile(r"&\s*(ssh|scp)\b(?P<rest>[^\r\n]*)")


def inline_script_calls(ps1: str) -> list[str]:
    """ssh calls whose remote command is not a plain `[sudo] bash /tmp/<file> <words>` (RT8's shape ran nothing)."""
    bad = []
    here = dict(re.findall(r"\$(\w+)\s*=\s*@'\r?\n(.*?)\r?\n'@", ps1, re.S))
    for m in _CALL.finditer(ps1):
        tool, rest = m.group(1), re.sub(r"\s+\d?>\S+\s*$", "", m.group("rest"))
        if tool == "scp":
            continue
        var = re.search(r"\$(\w+)\s*$", rest.strip())
        if var and var.group(1) in here:
            bad.append(m.group(0).strip())
            continue
        if var and var.group(1) == "remote":
            continue
        q = re.search(r'"(?P<cmd>[^"]*)"\s*$', rest) or re.search(r"'(?P<cmd>[^']*)'\s*$", rest)
        if not re.fullmatch(r"(sudo )?bash /tmp/[\w./-]+(?: [^\"`;&|#<>]*)?", q.group("cmd") if q else ""):
            bad.append(m.group(0).strip())
    return bad


def test_the_window_lines_run_files_by_path_never_quiet_are_ascii_and_name_rt14_only():
    ps1s = sorted(WINDOW.glob("*.ps1"))
    assert [p.name for p in ps1s] == ["run_window_cleanup.ps1", "run_window_copy.ps1", "run_window_fetch.ps1",
                                      "run_window_step.ps1", "window_common.ps1"]
    for p in ps1s + sorted(LOCAL.glob("*.ps1")) + [WINDOW / "rt14_vm.sh"]:
        raw = p.read_bytes()
        if p.suffix == ".ps1":     # the VM side (bash on prod) is UTF-8; the laptop lines are read by PS 5.1 as ANSI
            assert all(b < 0x80 for b in raw), f"{p.name} is not ASCII (Windows PowerShell 5.1 reads it as ANSI)"
        text = raw.decode("utf-8")
        assert inline_script_calls(text) == [], p.name
        assert not re.search(r"&\s*scp\b[^\r\n]*\s-q\b", text), p.name
        # RT12's names may not be left behind (RT12's lessons may be cited in comments)
        assert not re.search(r"icb-rt12|rt12_vm|rt12-window|RT12_SIM|RT12_STUB|(prod|icb)-release-v1\.63\.0", text), p.name
    step = (WINDOW / "run_window_step.ps1").read_text(encoding="ascii")
    remotes = re.findall(r"'((?:sudo )?bash /tmp/[^']+)'", step)
    assert len(remotes) == 6 and all(re.fullmatch(r"sudo bash /tmp/icb-[a-z0-9.-]+/[a-z0-9_]+\.sh( [a-z]+)?", r) for r in remotes)
    assert "| Out-Host" not in step and "& ssh -t" in step
    # NC: RT8's here-string shape and an inline quoted script are caught
    v1 = "$remote = @'\nsudo bash -c 'echo \"x\"'\n'@\n& ssh -t $Vm $remote\n"
    assert len(inline_script_calls(v1)) == 1
    assert len(inline_script_calls("& ssh -o BatchMode=yes $Vm \"cd /tmp && tar -xf x.tar\"\n")) == 1


def test_the_cleanup_names_are_exact_and_cover_this_window_only():
    text = (WINDOW / "rt14_vm.sh").read_text(encoding="utf-8")
    names = re.search(r'NAMES="([^"]*)"', text, re.S).group(1).replace("$MARK", "/tmp/icb-rt14-window.started").split()
    assert all(re.fullmatch(r"/tmp/icb-[A-Za-z0-9.-]+", n) for n in names), names
    for k in ("icb-release-v1.64.0", "icb-rt2-all", "icb-rt2-doors"):
        assert f"/tmp/{k}" in names and f"/tmp/{k}.tar" in names, k
    assert "/tmp/icb-rt14-window.started" in names and len(names) == 7
    assert not any("v1.63.0" in n or "rt12" in n for n in names)          # RT12 closed its own (19 Nov)
    assert re.search(r"case \"\$p\" in /tmp/icb-\*\) ;; \*\) stop CLEANUP", text)
    assert 'KITS="icb-release-v1.64.0 icb-rt2-all icb-rt2-doors"' in text


@needs_bash
def test_fetch_takes_only_a_checked_name():
    vm = posix(WINDOW / "rt14_vm.sh")
    r = run(f'bash "{vm}" fetch ../../etc/passwd; echo "rc=$?"')
    assert "STOP [FETCH]: fetch: the name must be rt14-window-back-" in r.stdout and "rc=1" in r.stdout
    r = run(f'bash "{vm}" fetch rt14-window-back-20261210-180000; echo "rc=$?"')    # NC: the name check passes
    assert "the name must be" not in r.stdout and "STOP [FETCH]" in r.stdout, r.stdout


# ── 6. the runbook's paste blocks ───────────────────────────────────────────
BLOCK = re.compile(r"PASTE INTO: (?P<win>[^\n]+)\n```\n(?P<cmd>[^\n]+)\n```\nFIRST LINE YOU SHOULD SEE: (?P<first>[^\n]+)\n"
                   r"IT WILL ASK FOR: (?P<asks>[^\n]+)\nWHEN IT ENDS: (?P<ends>[^\n]+)\nIF YOU SEE \"STOP\": (?P<stop>[^\n]+)")
STAGE = r"C:\Users\micge\Documents\icb-rt14-stage\window"
LOCAL_STAGE = r"C:\Users\micge\Documents\icb-rt14-stage\local"


def block_problems(md: str) -> list[str]:
    rows = re.findall(r"'([a-z-]+)'\s*=\s*@\('(\d)', '([^']+)'", (WINDOW / "run_window_step.ps1").read_text(encoding="ascii"))
    plan = {k: (n, label) for k, n, label in rows}
    probs = []
    for b in BLOCK.finditer(md.replace("\r\n", "\n")):
        cmd = b["cmd"]
        if not all(0x20 <= ord(c) < 0x7F for c in cmd):
            probs.append(f"not ASCII: {cmd}")
        if re.search(r"<[a-z]+>|__[A-Z_]+__", cmd):
            probs.append(f"placeholder: {cmd}")
        m = re.fullmatch(r'powershell -NoProfile -ExecutionPolicy Bypass -File "(?P<path>[^"]+)"(?: (?P<step>\S+))?', cmd)
        if m:
            folder, name = m["path"].rsplit("\\", 1)
            if not any((d / name).exists() for d in {STAGE: [WINDOW], LOCAL_STAGE: [LOCAL]}.get(folder, [])):
                probs.append(f"not a staged line: {m['path']}")
            if name == "run_window_step.ps1":
                step = m["step"]
                if step not in plan:
                    probs.append(f"unknown step '{step}'")
                    continue
                n, label = plan[step]
                if not b["first"].startswith(f"######## RT14 window step {n} {label} . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head "):
                    probs.append(f"first line for {step}: {b['first']}")
                if not b["ends"].startswith(f"######## DONE - step {n} ({step}) ended with exit 0."):
                    probs.append(f"end line for {step}: {b['ends']}")
                if "sudo" not in b["asks"]:
                    probs.append(f"{step}: says it asks for nothing, but runs sudo")
    return probs


def test_the_runbook_blocks_are_paste_safe_and_name_what_the_lines_print():
    md = RUNBOOK.read_text(encoding="utf-8").replace("\r\n", "\n")
    blocks = list(BLOCK.finditer(md))
    # A build, B start.bat, C :8000 check; the window's 8 lines (7 is the browser); the close (10)
    assert len(blocks) == 12, len(blocks)
    assert block_problems(md) == []
    assert [b["cmd"] for b in blocks][:3] == [
        f'powershell -NoProfile -ExecutionPolicy Bypass -File "{LOCAL_STAGE}\\build_mes_app.ps1"',
        '"C:\\Users\\micge\\Documents\\icb-platform\\scripts\\start.bat"',
        f'powershell -NoProfile -ExecutionPolicy Bypass -File "{LOCAL_STAGE}\\check_8000.ps1"']
    steps = [re.search(r'run_window_step\.ps1" (\S+)$', b["cmd"]) for b in blocks]
    assert [s[1] for s in steps if s] == ["preflight", "all-before", "deploy", "all-after", "doors", "verify"]
    for name, label in (("run_window_copy.ps1", "copy (step 1)"), ("run_window_fetch.ps1", "fetch (step 9)"),
                        ("run_window_cleanup.ps1", "close (step 10): prod /tmp cleanup")):
        assert f"Enter-Window '{label}'" in (WINDOW / name).read_text(encoding="ascii")
        assert f"######## RT14 window {label} . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head" in md
    assert "######## RT14 :8000 check (read only) . http://127.0.0.1:8000" in md
    assert "######## RT14 rebuild the MES app . clone C:\\Users\\micge\\Documents\\icb-platform . port 8000" in md
    assert 'Write-Host "######## RT14 rebuild the MES app . clone $Clone . port $Port . ' in (LOCAL / "build_mes_app.ps1").read_text(encoding="ascii")
    # the view-only acceptance (ratified default 5): its own line; the URLs Michael opens
    assert "\nDo not click Accept, Update, Save or Apply.\n" in md
    assert "https://mes.icecoldgrp.online/mes-app/costings" in md and "https://mes.icecoldgrp.online/mes/calculator" in md
    assert "Official quotes are issued from SAP." in md and '"Edit quantity for this quote"' in md
    # steps 3 and 5: the page Michael clicks, named
    assert md.count("`https://192.168.0.251/admin/costing-audit`") == 2


def test_negative_control_a_placeholder_or_an_unknown_step_is_caught():
    md = RUNBOOK.read_text(encoding="utf-8").replace("\r\n", "\n")
    assert any("unknown step 'door'" in p for p in block_problems(md.replace('run_window_step.ps1" doors', 'run_window_step.ps1" door', 1)))
    assert any(p.startswith("placeholder:") for p in block_problems(md.replace('run_window_fetch.ps1"', 'run_window_fetch.ps1" <ts>', 1)))
    assert any(p.startswith("first line for all-after") for p in block_problems(
        md.replace("######## RT14 window step 5 All after (read only)", "######## RT14 window step 5 All after", 1)))


def test_the_kit_names_its_lane_and_place():
    rel = RELEASE.read_text(encoding="utf-8")
    assert re.search(r"^BASE=/tmp/icb-release-v1\.64\.0$", rel, re.M) and re.search(r"^ICB_LANE=RT14$", rel, re.M)
    st = (KIT / "mkstage_window.sh").read_text(encoding="utf-8")
    assert 'KITS="icb-release-v1.64.0 icb-rt2-all icb-rt2-doors"' in st or "icb-release-v1.64.0 icb-rt2-all icb-rt2-doors" in st
    assert "LANE=RT14" in st and "REBOOT_GUARD=1" in st


# ── 7. the window's evidence (the OUTCOME, 11 Dec 2026; RT14_RULING_1 Q1: the one allowed change) ───────────────────
EVIDENCE = ROOT / "docs" / "audit" / "rt14_2026-12" / "prod" / "window_20261211"
PRE = EVIDENCE / "icb-rt2-all" / "out-pre-20261211-061506"
POST = EVIDENCE / "icb-rt2-all" / "out-post-20261211-062228"
RT12_POST = ROOT / "docs" / "audit" / "rt12_2026-11" / "prod" / "window_20261118" / "icb-rt2-all" / "out-post-20261118-200153"
AFTER_COUNTS = {   # prod's audit after the deploy (= RT12's 18 Nov counts); before, every ACCEPTED read EXPIRED
    "smoke": {"FLAG": 3, "ACCEPTED": 27, "PASS": 159, "SKIP": 45},
    "chillers": {"PASS": 590, "SKIP": 126},
    "freezers": {"FLAG": 16, "ACCEPTED": 64, "PASS": 493, "SKIP": 117},
    "icecream": {"ACCEPTED": 40, "PASS": 416, "SKIP": 116, "UNVERIFIABLE": 40},
    "explosive": {"ACCEPTED": 3, "PASS": 528, "SKIP": 117, "UNVERIFIABLE": 36},
}
RT12_SHA = {"smoke": "e201dfa3", "chillers": "62503edc", "freezers": "98ee10da", "icecream": "3a26c481",
            "explosive": "91e16ca2"}     # RT12's OUTCOME: each pack's CSV, byte-identical in its four runs
EXPIRED_REASON = re.compile(r"accepted entry (\d+) review_by 2026-11-30 has passed")


def csv_rows(text: str) -> dict:
    """One audit CSV report -> {(scenario, excel section, MES section): the whole row}."""
    import csv
    import io
    rows = {}
    for r in csv.DictReader(io.StringIO(text)):
        key = (r["scenario_id"], r["section_excel"], r["section_mes"])
        assert key not in rows, key
        rows[key] = r
    return rows


def renewal(before: str, after: str):
    """One pack's CSV before and after -> (same, renewed, moved keys, entries renewed). Renewed = EXPIRED with the
    reason 'accepted entry N review_by 2026-11-30 has passed' before, ACCEPTED with no reason after, every other column
    equal. Anything else that differs, a cell on one side only, or a cell still EXPIRED after, is moved."""
    a, b = csv_rows(before), csv_rows(after)
    same, renewed, moved, entries = 0, 0, [], set()
    for k in sorted(a.keys() | b.keys()):
        x, y = a.get(k), b.get(k)
        if x == y and x["status"] != "EXPIRED":
            same += 1
            continue
        m = EXPIRED_REASON.fullmatch(x["reason"]) if x and y else None
        if (m and x["status"] == "EXPIRED" and y["status"] == "ACCEPTED" and y["reason"] == ""
                and all(x[f] == y[f] for f in x if f not in ("status", "reason"))):
            renewed += 1
            entries.add(int(m[1]))
        else:
            moved.append(k)
    return same, renewed, moved, entries


def _pack(d: Path, pack: str) -> str:
    return (d / "reports" / f"prod_{pack}.csv").read_text(encoding="utf-8")


def _edit(text: str, pick, change) -> str:
    """A copy of a CSV report with one row changed (the first row `pick` accepts)."""
    import csv
    import io
    rows = list(csv.DictReader(io.StringIO(text)))
    change(next(r for r in rows if pick(r)))
    out = io.StringIO()
    w = csv.DictWriter(out, fieldnames=list(rows[0]), lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    return out.getvalue()


def test_the_window_evidence_reads_the_one_allowed_change_cell_for_cell():
    from collections import Counter
    same = renewed = 0
    entries: set[int] = set()
    for pack, want in AFTER_COUNTS.items():
        s, r, moved, e = renewal(_pack(PRE, pack), _pack(POST, pack))
        assert moved == [], (pack, moved[:3])
        assert r == want.get("ACCEPTED", 0), pack
        assert dict(Counter(row["status"] for row in csv_rows(_pack(POST, pack)).values())) == want, pack
        before = Counter(row["status"] for row in csv_rows(_pack(PRE, pack)).values())
        assert before.get("ACCEPTED", 0) == 0 and before.get("EXPIRED", 0) == want.get("ACCEPTED", 0), pack
        same, renewed, entries = same + s, renewed + r, entries | e
    assert (same, renewed, entries) == (2802, 134, {0, 1, 2, 3, 4, 6})
    assert "BEFORE_EQUALS_AFTER: yes (2802 the same, 134 renewed, of 2936 cells)" in (POST / "gate.txt").read_text(encoding="utf-8")
    for out, run_no in ((PRE, 55), (POST, 56)):
        cmp = (out / "compare.txt").read_text(encoding="utf-8")
        assert f"page run #{run_no}: All" in cmp and "PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical)" in cmp


@pytest.mark.parametrize("pick, change", [
    (lambda r: r["status"] == "ACCEPTED", lambda r: r.update(mes_total=f"{float(r['mes_total']) + 0.01:.2f}")),  # a cent
    (lambda r: r["status"] == "ACCEPTED",                                                                         # still EXPIRED
     lambda r: r.update(status="EXPIRED", reason="accepted entry 6 review_by 2026-11-30 has passed")),
    (lambda r: r["status"] == "PASS", lambda r: r.update(status="ACCEPTED")),                                     # a new acceptance
    (lambda r: r["status"] == "FLAG", lambda r: r.update(status="PASS", reason="")),                              # a FLAG cleared
], ids=["a-cent", "still-expired", "new-acceptance", "flag-cleared"])
def test_negative_controls_any_other_change_in_the_evidence_is_moved(pick, change):
    before, after = _pack(PRE, "freezers"), _pack(POST, "freezers")
    s, r, moved, _ = renewal(before, after)
    assert moved == [] and (s, r) == (626, 64)
    s2, r2, moved2, _ = renewal(before, _edit(after, pick, change))
    assert len(moved2) == 1 and s2 + r2 + 1 == s + r


def test_negative_control_a_cell_missing_after_is_moved():
    after = _pack(POST, "freezers").replace("\r\n", "\n")
    lines = after.split("\n")
    short = "\n".join(lines[:1] + lines[2:])
    assert renewal(_pack(PRE, "freezers"), short)[2] == [next(iter(csv_rows(after)))]


def test_the_all_after_is_byte_identical_to_rt12s_18_nov_reports():
    import hashlib

    def raw(d: Path, pack: str) -> bytes:   # as prod wrote it: the csv module ends rows with CRLF (git may store LF)
        return (d / "reports" / f"prod_{pack}.csv").read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    for pack, sha in RT12_SHA.items():
        assert raw(POST, pack) == raw(RT12_POST, pack), pack
        assert hashlib.sha256(raw(POST, pack)).hexdigest().startswith(sha), pack
    # NC: the All before is not — it read EXPIRED where 18 Nov read ACCEPTED (chillers holds no accepted cell)
    assert [p for p in RT12_SHA if raw(PRE, p) != raw(RT12_POST, p)] == ["smoke", "freezers", "icecream", "explosive"]


def _git_show(spec: str) -> str:
    p = subprocess.run(["git", "-C", str(ROOT), "show", spec], capture_output=True, text=True, encoding="utf-8")
    return p.stdout if p.returncode == 0 else ""


def test_the_outcome_records_the_window_the_change_and_the_findings():
    md = RUNBOOK.read_text(encoding="utf-8").replace("\r\n", "\n")
    out = md[md.index("\n## OUTCOME\n"):]
    flat = " ".join(out.split())
    for want in ("prod = v1.64.0 `a0fac11`", "2 802 are the same and 134 are renewed", "`review_by 2026-11-30 → 2027-02-28`",
                 "`QUOTES_UNCHANGED_SINCE_DEPLOY = 106 9c506e27…`", "byte-identical to RT12's of 18 Nov",
                 "entries 0, 1, 2, 3, 4 and 6", "Accepted entry 5", "stale local tag `v1.47.1`",
                 "docs/audit/rt14_2026-12/prod/window_20261211/", "| **All (2 702)** | **16** | **107** | 2 027 | 476 | 76 |"):
        assert want in flat, want
    assert not BLOCK.search(out)                                       # the OUTCOME adds no paste block
    rel = EVIDENCE / "icb-release-v1.64.0"
    oc = (rel / "out-deploy-20261211-061711" / "OUTCOME.txt").read_text(encoding="utf-8")
    assert "deployed      443a7b7 -> a0fac11" in oc and "letterhead    gate at start-up: False" in oc
    assert "dependency    none" in oc and "now 106 9c506e27170ccef4e47cf79cd8334308" in oc
    verify = (rel / "out-verify-20261211-063912" / "run.log").read_text(encoding="utf-8")
    assert "PASS QUOTES_UNCHANGED_SINCE_DEPLOY = 106 9c506e27170ccef4e47cf79cd8334308" in verify
    assert "######## VERIFY: 0 check(s) failed" in verify and "   FAIL " not in verify
    # RT12's queued finding 2, on prod: every run.log ends with its ######## line
    logs = sorted(EVIDENCE.rglob("run.log"))
    assert len(logs) == 5
    for log in logs:
        last = log.read_text(encoding="utf-8").replace("\r\n", "\n").rstrip("\n").split("\n")[-1]
        assert last.startswith("######## "), (log, last)
    # NC: the runbook as committed before the window carries none of it
    before = _git_show("a0fac11:docs/runbooks/prod-deploy-v1.64.0.md")
    if not before:
        pytest.skip("a0fac11 is not in this checkout's history")
    assert "The OUTCOME is appended after the window." in before and "\n## OUTCOME\n" not in before
    assert not any(w in before for w in ("QUOTES_UNCHANGED_SINCE_DEPLOY = 106", "Accepted entry 5", "rt14-window-back-"))
