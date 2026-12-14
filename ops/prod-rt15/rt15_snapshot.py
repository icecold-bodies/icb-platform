"""RT15 §3.0 — the 15-body pricing snapshot by the DEPLOYED exporter, in a read-only session (run by rt15_discovery.sh
from /opt/icb-platform/backend, as the service's python). The same 15 bodies as the committed CI snapshot."""
import sys
from pathlib import Path

from sqlalchemy import text

from app.database import engine
from tools.costing_audit.mes_snapshot import export_snapshot

BODIES = [12, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26, 27, 34, 36, 37]

with engine.connect() as c:
    if c.execute(text("show transaction_read_only")).scalar() != "on":
        raise SystemExit("the app's session is not read-only: nothing exported")
export_snapshot(BODIES, Path(sys.argv[1]))
