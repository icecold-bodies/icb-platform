"""RT15 data sim: run the kit's own python file (argv[1]) unchanged under the Windows venv, for the fake prod in WSL.

Two things are the sim's, not prod's: the NAME icb_platform stands for the local mirror (the tool's target table is
pointed at icb_prodmirror, nothing else), and the folder the file writes to is printed as prod would print it."""
import os
import runpy
import sys

src, dst = os.environ.get("SIM_OUT_FROM", "").replace("/", "\\"), os.environ.get("SIM_OUT_TO", "")
out = sys.stdout
out.reconfigure(newline="\n", encoding="utf-8")


class _Out:
    def write(self, s):
        return out.write(s.replace(src + "\\", dst + "/").replace(src, dst) if src and dst else s)

    def __getattr__(self, k):
        return getattr(out, k)


sys.stdout = _Out()
sys.argv = sys.argv[1:]
sys.path.insert(0, os.environ["PYTHONPATH"])
if sys.argv[0].endswith("audit_pricing_corrections.py"):
    import importlib.util
    spec = importlib.util.spec_from_file_location("audit_pricing_corrections", sys.argv[0])
    mod = importlib.util.module_from_spec(spec)
    sys.modules["audit_pricing_corrections"] = mod
    spec.loader.exec_module(mod)
    mod.TARGETS["prod"] = "icb_prodmirror"
    if os.environ.get("SIM_DIE"):                      # the machine goes down between the writes and the commit
        mod.verify_applied = lambda *_a: os._exit(137)
    sys.exit(mod.main(sys.argv[1:]))
runpy.run_path(sys.argv[0], run_name="__main__")
