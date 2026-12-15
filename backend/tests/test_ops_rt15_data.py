"""RT15 — the apply kit (ops/prod-rt15: rt15_data.sh, run_data.ps1, mkstage_data.sh) and its runbook.

The kit itself is rehearsed against a real database by sim/run_data_sim.sh and sim/ps51/run_data_blocks.ps1 (43 + 25
checks; they need WSL and the local prod mirror, so not here). What CI can hold:

  1. the kit and the tool speak the same words: the kit's own `counts` and the APPLIED line, on the tool's real output;
  2. mkstage counts the plan as the manifest holds it, and refuses a third word that approves nothing;
  3. the order on prod: the gates, the dry-run, the saved costings, the backup, and only then the one write;
  4. the laptop line: ASCII, files run by path, a step it does not know refused before anything;
  5. the runbook: four blocks of the agreed shape, and the figures Michael checks on screen are the manifest's.
Bash parts run the kit's own functions in Git Bash (skipped where there is no bash).
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest
import yaml

from test_ops_rt6 import needs_bash, posix, run
from test_ops_rt9 import BLOCK, inline_script_calls
from test_ops_rt10 import ps_case_collisions
from test_rt15_finn_tool import _doc, _run, _write, world  # noqa: F401  (the fixture)

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / "ops" / "prod-rt15"
MANIFEST = ROOT / "docs" / "audit" / "rt15_2026-12" / "manifest_finn.yaml"
RUNBOOK = ROOT / "docs" / "runbooks" / "prod-apply-rt15.md"
STAGE = r"C:\Users\micge\Documents\icb-rt15-stage"
LISTS = ("changes", "materials", "remove", "draft_edits")


def _text(p: Path) -> str:
    return p.read_text(encoding="utf-8").replace("\r\n", "\n")


SH, MK, PS1 = _text(KIT / "rt15_data.sh"), _text(KIT / "mkstage_data.sh"), _text(KIT / "run_data.ps1")


def _one_line(text: str, start: str) -> str:
    hits = [ln for ln in text.split("\n") if ln.startswith(start)]
    assert len(hits) == 1, f"{start}: {len(hits)}"
    return hits[0]


def _plans(c, m, r, d) -> tuple[str, str]:
    """PLAN_TODO and PLAN_DONE as mkstage writes them (its own template lines, filled in)."""
    out = []
    for key in ("PLAN_TODO=", "PLAN_DONE="):
        t = _one_line(MK, key)[len(key):].strip('"')
        for var, val in (("$C", c), ("$M", m), ("$R", r), ("$D", d)):
            t = t.replace(var, str(val))
        assert "$" not in t
        out.append(t)
    return out[0], out[1]


# ── 1. the kit and the tool ──────────────────────────────────────────────────
@needs_bash
def test_the_kit_reads_the_tools_own_lines(world, tmp_path, capsys):  # noqa: F811
    doc = _doc(world)
    mf, (todo, done) = _write(tmp_path, doc), _plans(*(len(doc[k]) for k in LISTS))

    def counts() -> str:
        f = tmp_path / "out.txt"
        f.write_text(capsys.readouterr().out, encoding="utf-8", newline="\n")
        return run(f'{_one_line(SH, "counts() {")}\ncounts "{posix(f)}"').stdout.strip()
    assert _run("--manifest", mf) == 0
    assert counts() == todo
    assert _run("--manifest", mf, "--apply", "--out-dir", str(tmp_path)) == 0
    applied = [ln for ln in capsys.readouterr().out.split("\n") if ln.startswith("APPLIED ")]
    assert len(applied) == 1
    (tmp_path / "apply.txt").write_text(applied[0] + "\n", encoding="utf-8", newline="\n")
    sed = re.search(r"journal=\$\((sed -n '[^']+') \"\$OUT/apply\.txt\"\)", SH).group(1)
    got = run(f'{sed} "{posix(tmp_path / "apply.txt")}"').stdout.strip()
    assert Path(got).is_file() and Path(got).name.startswith("pricing_corrections_journal_test_")
    assert _run("--manifest", mf) == 0
    assert counts() == done


# ── 2. the stage ─────────────────────────────────────────────────────────────
@needs_bash
def test_the_stage_counts_the_plan_the_manifest_holds():
    doc = yaml.safe_load(MANIFEST.read_text(encoding="utf-8"))
    fn = _one_line(MK, "n() {").replace('"$K/stage/manifest_finn.yaml"', f'"{posix(MANIFEST)}"')
    out = run(fn + "\n" + "\n".join(f"n {k}" for k in LISTS)).stdout.split()
    assert [int(x) for x in out] == [len(doc[k]) for k in LISTS]
    assert all(int(x) > 0 for x in out)


@needs_bash
@pytest.mark.parametrize("word", ["", "approved", "approved:", "approved: ", "yes", "APPROVED: Burt"])
def test_negative_control_a_stage_is_not_approved_by_accident(word, tmp_path):
    case = re.search(r'^case "\$\{3:\?.*?^esac$', MK, re.S | re.M).group(0)
    script = tmp_path / "case.sh"
    script.write_text(case + '\necho "APPROVED=$APPROVED"\n', encoding="utf-8", newline="\n")
    r = run(f'bash "{posix(script)}" out sha "{word}"')
    assert r.returncode != 0 and "APPROVED=" not in r.stdout, r.stdout
    assert run(f'bash "{posix(script)}" out sha dryrun-only').stdout == "APPROVED=no\n"
    assert run(f'bash "{posix(script)}" out sha "approved: Burt 18 Dec, RULING_2 \'x\' \\$(id)"').stdout == \
        "APPROVED=Burt 18 Dec RULING_2 x id\n"                      # nothing a shell would run reaches expected.env


def test_the_stage_takes_every_file_from_the_commit_and_the_helper_gets_this_kits_names():
    assert MK.count('blob ') >= 6 and "cat-file blob" in MK and not re.search(r"^\s*cp ", MK, re.M)
    vm = _text(KIT / "rt15_vm.sh").replace("icb-rt15-discovery", "icb-rt15-data").replace(
        "/tmp/icb-rt15-vm.sh", "/tmp/icb-rt15-data-vm.sh")                             # what mkstage's two seds do
    for need in ("KIT=icb-rt15-data\n", "/tmp/icb-rt15-data-vm.sh", "/tmp/icb-rt15-data-report.txt", "/tmp/icb-rt15-data-back.tar"):
        assert need in vm, need
    assert "discovery" not in re.sub(r"(?m)^\s*#.*$", "", vm)
    for p in ("/tmp/icb-rt15-data-report.txt", "/tmp/icb-rt15-data-back.tar"):
        assert p in SH and p in PS1


# ── 3. the order on prod ─────────────────────────────────────────────────────
def _at(text: str, *marks: str) -> list[int]:
    at = [text.find(m) for m in marks]
    assert -1 not in at, [m for m, i in zip(marks, at) if i < 0]
    return at


def test_every_gate_comes_before_the_one_write():
    apply_ = SH[SH.index("\nmain() {"):SH.index("\nrevert() {")]
    order = _at(apply_, "icb_where_check ||", "sha256sum -c --quiet SHA256SUMS", '[ "$APPROVED" = no ]', "EXPECT_ALEMBIC\" ] ||",
                'dry "$OUT/dryrun.txt"', '[ "$p" = "$PLAN_TODO" ] ||', "saved before ||", "\n  backup\n",
                "deployed '' \"$TOOL\" --target prod --manifest \"$MANIFEST\" --apply", 'dry "$OUT/after.txt"', "saved_same\n")
    assert order == sorted(order)
    undo = SH[SH.index("\nrevert() {"):]
    order = _at(undo, '[ "$1" = "$PLAN_DONE" ] ||', "MANIFEST_SHA", "saved before ||", "\n  backup\n",
                "deployed '' \"$TOOL\" --target prod --revert \"$journal\"", 'dry "$OUT/after.txt"', "saved_same\n")
    assert order == sorted(order)
    # two sessions in the whole file may write, and both are the tool; everything else is read only
    assert SH.count("deployed ''") == 2 and len(re.findall(r'deployed "\$RO"', SH)) == 3
    assert "PGOPTIONS=$RO psql" in SH and SH.count("psql ") == 1


def test_a_stop_after_the_write_never_says_that_nothing_changed():
    for part in (SH[SH.index("the apply: one transaction"):SH.index("\nrevert() {")], SH[SH.index("the revert of $("):SH.index("# a dropped connection")]):
        first = part.index('STATE="')
        assert part.index("deployed ''") > first                     # the wording changes BEFORE the write starts
        assert "NOT known until the dry-run is run again" in part[first:part.index("\n", first)]
    assert "trap '' HUP" in SH and "\nset -e" not in SH
    tail = SH[SH.index("chown "):]
    assert not re.search(r'tee -a|>>|"\$BACK"\s*\.', tail)           # nothing written after the hand-over
    assert 'rm -rf --one-file-system -- "$BASE" "$BASE.tar"' in SH


# ── 4. the laptop line ───────────────────────────────────────────────────────
def test_the_line_is_ascii_and_runs_files_by_path():
    for p in (KIT / "run_data.ps1", KIT / "sim" / "ps51" / "run_data_blocks.ps1"):
        raw = p.read_bytes()
        assert all(b < 0x80 for b in raw), f"{p.name} is not ASCII (Windows PowerShell 5.1 reads it as ANSI)"
        assert ps_case_collisions(raw.decode("ascii")) == [], p.name
    remote = re.findall(r"""['"]((?:sudo )?bash /tmp/[^'"]+)['"]""", PS1)
    assert remote == ["bash /tmp/icb-rt15-data-vm.sh where", "bash /tmp/icb-rt15-data-vm.sh unpack",
                      "sudo bash /tmp/icb-rt15-data/rt15_data.sh $Step", "bash /tmp/icb-rt15-data-vm.sh readback"]
    assert [c for c in inline_script_calls(PS1) if "rt15_data.sh $Step" not in c] == []
    assert PS1.count("192.168.0.251") == 1 and "& scp -q" not in PS1
    # $Step reaches prod, so it is one of three words before anything else runs, capitals included
    guard = PS1.index("@('dryrun', 'apply', 'revert') -cnotcontains $Step")
    assert guard < PS1.index("& scp ") and guard < PS1.index("& ssh ")


def test_a_lost_connection_is_not_reported_as_nothing_changed():
    lost = PS1[PS1.index("if ($rc -eq 255)"):PS1.index("# ---- 4.")]
    assert "Stop-Step LOST" in lost and "paste the DRYRUN line" in lost and "nothing was changed" not in lost


# ── 5. the runbook ───────────────────────────────────────────────────────────
def _cut(s: str) -> str:
    return re.split(r"\s*[…→]", s)[0].strip()


def test_the_runbook_blocks_are_the_agreed_shape_and_the_kits_own_words():
    blocks = list(BLOCK.finditer(_text(RUNBOOK)))
    kit = [b for b in blocks if "run_data.ps1" in b["cmd"]]
    assert len(blocks) == 4 and [b["cmd"].rsplit(" ", 1)[1] for b in kit] == ["dryrun", "apply", "revert"]
    for b in kit:
        step = b["cmd"].rsplit(" ", 1)[1]
        assert b["cmd"] == f'powershell -NoProfile -ExecutionPolicy Bypass -File "{STAGE}\\data\\run_data.ps1" {step}'
        label = "dryrun (read only)" if step == "dryrun" else step
        assert b["first"].startswith(f"######## RT15 FINN plywood: {label} . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head a0fac11")
        assert "VM password" in b["asks"]
        end = _cut(b["ends"]).replace("(apply)", "($MODE)") if f'echo "{_cut(b["ends"])}' not in SH else _cut(b["ends"])
        assert f'echo "{end}' in SH, b["ends"]
        # only the read-only step may promise "nothing was changed"
        assert ("nothing was changed" in b["stop"]) == (step == "dryrun")
    closing = [b for b in blocks if b not in kit][0]
    assert closing["cmd"] == f'powershell -NoProfile -ExecutionPolicy Bypass -File "{STAGE}\\discovery\\run_discovery.ps1"'


def test_the_figures_michael_checks_are_the_manifests():
    md = _text(RUNBOOK)
    doc = yaml.safe_load(MANIFEST.read_text(encoding="utf-8"))
    price = {m["new"]["name"]: m["new"]["price_per_unit"] for m in doc["materials"] if "price_per_unit" in (m.get("new") or {})}
    seen = re.findall(r"(\d+MM FINN PLYWOOD) at R ([0-9.]+)", md)
    assert len(seen) == 4
    for name, shown in seen:
        assert f"{price[name]:.2f}" == shown, name
    assert "https://192.168.0.251/mes-app/" in md and "/admin/settings" in md


def test_the_numbers_michael_reads_back_are_the_manifests():
    """The dry-run numbers the runbook tells Michael to expect are the plan the stage will hold (mkstage counts them)."""
    md = _text(RUNBOOK).replace("\n", " ")
    doc = yaml.safe_load(MANIFEST.read_text(encoding="utf-8"))
    todo, _done = _plans(*(len(doc[k]) for k in LISTS))
    assert f"**{todo.replace('|', ' ')}**" in md
