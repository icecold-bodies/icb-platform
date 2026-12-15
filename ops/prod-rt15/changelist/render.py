"""RT15 §3.0 — the change list Burt signs: one workbook and one short PDF, from impact.py's output and prod's read.

    python render.py <dir with impact.json and rt15_prod.json> <out dir> [<a line printed on both, e.g. a TEST warning>]

Quote numbers only on the live-costings sheet (G4); the PDF carries their counts, not the numbers.
"""
from __future__ import annotations

import json
import re
import sys
from datetime import date
from pathlib import Path

KIND = {"floor": "Floor", "floor choice": "Floor (a radio choice)", "floor choice removed": "Floor choice removed",
        "meat sides": "Sides", "explosive rear doors": "Rear double doors", "kick plates removed": "Laminated kick plates"}


def nice(name: str) -> str:
    return (name.title().replace("Icecream Body", "Ice cream").replace(" And ", " and ").replace(" To ", " to ")
            .replace("Up to", "up to").replace(" Up", " up").replace(" Meter", " m").replace("Small-Medium", "Small-Med"))


def day(prod: dict) -> str:
    d = date.fromisoformat(prod["read_at"][:10])
    return f"{d.day} {d:%B %Y}"


def rand(v, sign=False) -> str:
    return "" if v is None else (f"{'+' if sign and v > 0 else ''}{v:,.2f}" if abs(v) > 0.004 else "0.00")


def floor_on(costing: dict):
    """R per m2 of the floor board a saved costing carries (a per-sheet line of its day converted), or None."""
    from plan import PER_SHEET
    ln = next((x for x in costing["lines"] if x["category"] == "FLOOR" and not x["excluded"] and x["line_cost"]
               and re.search(r"ply|pheno", x["material"], re.I)), None)
    if ln is None:
        return None
    return ln["unit_price"] / (2.98 if PER_SHEET.search(ln["formula"] or "") else 1)


def load(folder: Path):
    doc = json.loads((folder / "impact.json").read_text(encoding="utf-8"))
    prod = json.loads((folder / "rt15_prod.json").read_text(encoding="utf-8"))
    live: dict[int, list] = {}
    for c in prod["costings"]:
        if c["latest"]:
            live.setdefault(c["trailer_type_id"], []).append(c)
    return doc["plan"], doc["impact"], prod, live


def sign_rows(plan) -> list[dict]:
    out = []
    for r in plan["changes"]:
        now, new = r["now"], r["new"]
        per = "each" if now["basis"] == "each" else "m²"
        out.append({"body": nice(r["body"]), "part": KIND[r["kind"]], "line": r["bom_id"], "now": now["material"],
                    "now_price": round(now["per_m2"], 2), "per": per, "basis": now["basis"],
                    "sheet": now["price"] if now["basis"] == "per sheet" else None,
                    "new": new["material"] if new else "removed", "new_price": new["price"] if new else None,
                    "delta": r["delta"], "note": r["note"][:1].upper() + r["note"][1:], "flag": r["flag"], "kind": r["kind"]})
    return out


def questions(plan, impact, prod) -> list[tuple[str, str, str]]:
    """Burt's five (RT15_RULING_1): what it is about, the question, what happens until he answers. Figures from the rows."""
    from plan import EXPLOSIVE, FINN, MEAT
    ch = {(r["kind"], r["body_id"]): r for r in plan["changes"]}
    now = lambda kind, b: ch[(kind, b)]["now"]["per_m2"]  # noqa: E731
    area = {b["id"]: b["drd"]["floor_m2"] for b in impact}
    doors = [b for b in EXPLOSIVE if ("explosive rear doors", b) in ch]
    low = next(float(m["price_per_unit"]) for m in prod["materials"] if m["id"] == 943)      # 4 mm PF on the other lines
    pf = {r["body_id"]: r["now"]["per_m2"] for r in plan["same"] if r["section"] == "FLOOR" and r["body_id"] in MEAT}
    manni = next(ln for ln in prod["lines"] if ln["id"] == 298)
    out = [("Freezer 2.3 m and Chiller 2.3 m: floor",
            f"Correct both 9 mm floors to the list price, R {FINN[9]:.2f} per m²? Today the Freezer is R {now('floor', 19):.2f} "
            f"and the Chiller R {now('floor', 25):.2f}.", "Today's prices stay"),
           ("Explosive up to 2.7: floor",
            f"May the 12 mm FINN floor come down to the list price, R {FINN[12]:.2f} per m²? Today the 9 mm floor is "
            f"R {now('floor', 34):.2f}. Worth about R {area[34] * (now('floor', 34) - FINN[12]):.0f} on a 2.3 m body.",
            f"R {now('floor', 34):.2f} stays"),
           ("Explosive 2.7 to 4.8, and 4.9 and up: rear double doors",
            f"May the 4 mm PF come down to R {low:.2f} per m², the price on the other bodies? Today it is "
            f"R {now('explosive rear doors', doors[0]):.2f}. Worth about R 90 to R 100 a body.",
            f"R {now('explosive rear doors', doors[0]):.2f} stays"),
           ("Meat Hanger Large and Small-Med: floor",
            f"Stop offering the cheaper PF floor, so that only FINN can be quoted? PF is R {pf[12]:.2f} (Large) and "
            f"R {pf[36]:.2f} (Small-Med) per m². On a 6.5 m Large, PF is about R {area[12] * (FINN[21] - pf[12]):,.0f} cheaper "
            "than 21 mm FINN.", "PF stays on offer"),
           ("Manni Rigids CB: floor",
            f"Include this body in the FINN change? It has an 18 mm FINN floor at R {manni['unit_price_override']:.2f} per m² and "
            "is not on this list. If yes, which thickness?", "Left out, unchanged")]
    return [tuple(re.sub(r"\bR (?=\d)", "R\u00a0", t) for t in q) for q in out]      # an amount never splits over two lines


def workbook(path: Path, plan, impact, prod, live, banner: str) -> None:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    wb = Workbook()
    head, thin = PatternFill("solid", fgColor="1F3864"), Side(style="thin", color="BFBFBF")
    amber, grey = PatternFill("solid", fgColor="FFF2CC"), PatternFill("solid", fgColor="F2F2F2")

    def sheet(title, intro, columns, rows, marks=None, first=False):
        ws = wb.active if first else wb.create_sheet()
        ws.title = title
        ws["A1"], ws["A1"].font = intro[0], Font(bold=True, size=14)
        at = 2
        for line in intro[1:] + ([banner] if banner else []):
            ws.cell(at, 1, line).font = Font(bold=line == banner, color="C00000" if line == banner else "404040")
            at += 1
        at += 1
        for i, (name, width, _) in enumerate(columns, 1):
            c = ws.cell(at, i, name)
            c.font, c.fill = Font(bold=True, color="FFFFFF"), head
            c.alignment = Alignment(wrap_text=True, vertical="center")
            ws.column_dimensions[get_column_letter(i)].width = width
        for k, row in enumerate(rows):
            for i, ((_, _, fmt), v) in enumerate(zip(columns, row), 1):
                c = ws.cell(at + 1 + k, i, v)
                c.alignment = Alignment(wrap_text=True, vertical="top")
                c.border = Border(bottom=thin)
                if fmt and isinstance(v, (int, float)):
                    c.number_format = fmt
                if marks and marks[k]:
                    c.fill = {"flag": amber, "total": grey}[marks[k]]
        ws.freeze_panes = ws.cell(at + 1, 2)
        ws.page_setup.orientation, ws.page_setup.paperSize = "landscape", 9
        ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.print_title_rows = f"{at}:{at}"
        return ws

    money, move = '#,##0.00', '+#,##0.00;-#,##0.00;0.00'
    rows = sign_rows(plan)
    sheet("Change list", ["FINN / Birch plywood: every line that changes", f"Prices read from the live system on "
                          f"{day(prod)}. Shaded lines need a decision. Saved costings are not touched."],
          [("Body", 24, None), ("Part", 22, None), ("Board now", 26, None), ("Now R", 11, money), ("per", 7, None),
           ("New board", 24, None), ("New R / m²", 11, money), ("Change R / m²", 12, move), ("Note", 46, None),
           ("To decide", 52, None), ("Burt: OK? (Y / N)", 12, None), ("Line no.", 9, None)],
          [(r["body"], r["part"], r["now"], r["now_price"], r["per"], r["new"], r["new_price"], r["delta"], r["note"],
            r["flag"], "", r["line"]) for r in rows], ["flag" if r["flag"] else None for r in rows], first=True)
    sheet("Cost per body", ["What each body costs before and after", "The pricing engine's own totals (cost, before "
                            "mark-up) for a new quote as the body opens, at one standard size, options not ticked."],
          [("Body", 24, None), ("Size (m)", 18, None), ("New floor", 11, None), ("Floor m²", 9, money),
           ("Cost now R", 14, money), ("Cost new R", 14, money), ("Change R", 12, move), ("Change %", 10, '+0.0%;-0.0%;0.0%'),
           ("Change R with a single rear door", 16, move)],
          [(nice(b["name"]), " x ".join(f"{v:g}" for v in b["size"]), f"{b['floor_mm']} mm", b["drd"]["floor_m2"],
            b["drd"]["before"], b["drd"]["after"], b["drd"]["move"], b["drd"]["move"] / b["drd"]["before"],
            b["srd"]["move"]) for b in impact])
    sheet("Questions", ["Five questions to answer", "Until a question is answered, the last column is what happens."],
          [("No.", 6, None), ("About", 34, None), ("Question", 90, None), ("Yes / No", 12, None), ("Until answered", 26, None)],
          [(i, about, q, "", until) for i, (about, q, until) in enumerate(questions(plan, impact, prod), 1)])
    from plan import FINN, FINN_SHEET, SHEET_M2
    sheet("FINN price list", ["The FINN / Birch prices used", f"One board is 2440 x 1220 mm = {SHEET_M2:.4f} m²."],
          [("Thickness", 12, None), ("R per board", 14, money), ("R per m²", 14, money)],
          [(f"{mm} mm", FINN_SHEET[mm], FINN[mm]) for mm in sorted(FINN)])
    m = plan["materials"]
    sheet("Materials", ["One board record per thickness", "Nothing is deleted: a retired record is switched off and can "
                        "be switched on again."],
          [("What happens", 18, None), ("Record", 40, None), ("Unit", 10, None), ("R", 11, money), ("Why / where used", 70, None),
           ("Id", 8, None)],
          [("Create", x["name"], x["unit"], x["price"], "New", "") for x in m["create"]]
          + [("Re-use", x["name"], x["unit"], x["price"], f"was '{x['was']['name']}', unit '{x['was']['unit_of_measure']}', "
              f"R {x['was']['price_per_unit']:.2f}; used by no other body", x["id"]) for x in m["reuse"]]
          + [("Retire", x["name"], x["unit"], x["price"], "No line uses it today" if x.get("idle") else "No line uses it after the change", x["id"]) for x in m["retire"]]
          + [("Keep", x["name"], x["unit"], x["price"], "Still used by: " + ", ".join(x["used_by"]), x["id"]) for x in m["kept"]]
          + [("Keep (misspelt)", x["name"], "", None, ("An option the quote page matches by its spelling: renaming it would "
              "switch its floor off. " if x["master"] else "Not part of this change. ") + "Used by: " + ", ".join(x["used_by"]),
              x["id"]) for x in m["typos"]])
    sheet("Not changing", ["Plywood lines that stay as they are", "Listed so nothing is missed."],
          [("Body", 24, None), ("Section", 14, None), ("Board", 28, None), ("R", 11, money), ("Basis", 11, None),
           ("Why", 60, None), ("Line no.", 9, None)],
          [(nice(r["body"]), r["section"], r["now"]["material"], r["now"]["price"], r["now"]["basis"].replace("m2", "m²"),
            r["why"], r["bom_id"]) for r in plan["same"]])
    rows, marks = [], []
    for b in plan["bodies"]:
        mine = sorted(live.get(b["id"], []), key=lambda c: (str(c["status"]), str(c["quote_number"])))
        new = next(r["new"]["price"] for r in plan["changes"] if r["kind"] == "floor" and r["body_id"] == b["id"])
        rows.append((nice(b["name"]), f"{len(mine)} live", "", "", "", None, new))
        marks.append("total")
        for c in mine:
            f = floor_on(c)
            rows.append(("", c["quote_number"], c["rev"], c["status"].replace("_", " "), c["created"], f and round(f, 2), None))
            marks.append(None)
    sheet("Live costings", ["Live costings on the bodies that change", "Their saved prices do not move. Re-quoting any of "
                            "them at the new prices is Burt's decision. Quote numbers only; the newest REV of each."],
          [("Body", 24, None), ("Quote number", 24, None), ("REV", 7, None), ("Status", 16, None), ("Saved", 12, None),
           ("Floor R / m² on the quote", 14, money), ("New R / m²", 11, money)],
          rows, marks)
    wb.save(path)


def pdf(path: Path, plan, impact, prod, live, banner: str) -> None:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    from xml.sax.saxutils import escape
    base = getSampleStyleSheet()
    cell = ParagraphStyle("c", parent=base["BodyText"], fontSize=8, leading=9.6, spaceBefore=0, spaceAfter=0)
    right = ParagraphStyle("r", parent=cell, alignment=2)
    white = ParagraphStyle("h", parent=cell, textColor=colors.white, fontName="Helvetica-Bold")
    h1 = ParagraphStyle("h1", parent=base["Title"], fontSize=17, leading=20, alignment=0, spaceAfter=2)
    h2 = ParagraphStyle("h2", parent=base["Heading2"], fontSize=11.5, spaceBefore=8, spaceAfter=3)
    body = ParagraphStyle("b", parent=base["BodyText"], fontSize=9.5, leading=12, spaceAfter=2)

    def table(cols, rows, marks=None):
        data = [[Paragraph(c[0], white) for c in cols]]
        for r in rows:
            data.append([Paragraph(escape(str(v)), right if c[2] else cell) for c, v in zip(cols, r)])
        t = Table(data, colWidths=[c[1] * mm for c in cols], repeatRows=1)
        st = [("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1F3864")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
              ("LINEBELOW", (0, 1), (-1, -1), 0.3, colors.HexColor("#BFBFBF")),
              ("TOPPADDING", (0, 0), (-1, -1), 1.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]
        st += [("BACKGROUND", (0, i), (-1, i), colors.HexColor("#FFF2CC")) for i, m in enumerate(marks or [], 1) if m]
        t.setStyle(TableStyle(st))
        return t

    rows = sign_rows(plan)
    today = {r["body_id"]: r["now"]["material"] for r in plan["changes"] if r["kind"] == "floor"}
    today.update({m["body_id"]: m["board_today"] for m in plan["radio"] if m["what"] == "default moves"})
    story = [Paragraph("FINN / Birch plywood on all bodies: the price change list", h1),
             Paragraph(f"Prices read from the live system on {day(prod)}. Nothing has been changed yet: this list "
                       "is signed first. Saved costings keep their prices. Lines shaded on page 2 belong to questions 1 to 3.", body)]
    if banner:
        story.append(Paragraph(f"<font color='#C00000'><b>{escape(banner)}</b></font>", body))
    story += [Paragraph("What each body costs, before and after", h2),
              Paragraph("Cost before mark-up, for a new quote at one standard size, rear double doors, no extras ticked. "
                        "Freezer 2.3 m and Chiller 2.3 m are shown with question 1 answered yes; until then they cost what they "
                        "cost today.", body),
              table([("Body", 48, 0), ("Size (m)", 34, 0), ("Floor now", 46, 0), ("New floor", 26, 0), ("Cost now R", 28, 1),
                     ("Cost new R", 28, 1), ("Change R", 24, 1), ("Change", 18, 1), ("Live quotes", 20, 1)],
                    [(nice(b["name"]), " x ".join(f"{v:g}" for v in b["size"]),
                      today[b["id"]],
                      f"{b['floor_mm']} mm FINN", rand(b["drd"]["before"]), rand(b["drd"]["after"]),
                      rand(b["drd"]["move"], True), f"{100 * b['drd']['move'] / b['drd']['before']:+.1f}%",
                      len(live.get(b["id"], []))) for b in impact])]
    story += [Paragraph("Five questions to answer", h2), table(
        [("", 7, 0), ("About", 50, 0), ("Question", 147, 0), ("Yes / No", 28, 0), ("Until answered", 40, 0)],
        [(i, about, q, "", until) for i, (about, q, until) in enumerate(questions(plan, impact, prod), 1)])]
    story += [Spacer(1, 12), Paragraph("Approved by: ______________________________ &nbsp;&nbsp;&nbsp; "
                                       "Date: ____________________", body),
              PageBreak(), Paragraph("Every line that changes", h2),
              table([("Body", 42, 0), ("Part", 34, 0), ("Board now", 44, 0), ("Now R", 17, 1), ("per", 13, 0),
                     ("New board", 38, 0), ("New R / m²", 18, 1), ("Change", 16, 1), ("Note", 50, 0)],
                    [(r["body"], r["part"], r["now"], rand(r["now_price"]), r["per"], r["new"], rand(r["new_price"]),
                      rand(r["delta"], True), r["note"]) for r in rows], [r["flag"] for r in rows])]

    def foot(c, d):
        c.setFont("Helvetica", 7.5)
        c.drawString(15 * mm, 8 * mm, f"ICB - FINN plywood change list - {date.today().isoformat()}")
        c.drawRightString(landscape(A4)[0] - 15 * mm, 8 * mm, f"Page {d.page}")
    SimpleDocTemplate(str(path), pagesize=landscape(A4), leftMargin=12 * mm, rightMargin=12 * mm, topMargin=12 * mm,
                      bottomMargin=14 * mm, title="FINN plywood change list", author="ICB").build(
        story, onFirstPage=foot, onLaterPages=foot)


def main(argv: list[str]) -> int:
    folder, out = Path(argv[0]), Path(argv[1])
    banner = argv[2] if len(argv) > 2 else ""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    plan, impact, prod, live = load(folder)
    for name, fn in (("RT15_FINN_change_list.xlsx", workbook), ("RT15_FINN_change_list.pdf", pdf)):
        fn(out / name, plan, impact, prod, live, banner)
        print(out / name)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
