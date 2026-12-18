"""Architecture figure of the D4.6 report (writes architecture.svg; convert with rsvg-convert).

Grid (px): three columns on one baseline, y = 60..604.
  scenario  x = 20..280    one box, full height
  CPD hub   x = 340..600   one box, full height
  bus       x = 660        vertical line, stubs to every model that reads the scenario
  models    x = 720..1180  eight boxes, 56 high, 12 apart (pitch 68)
Arrows run along the row centres; the scenario-to-CPD arrow sits at mid-height (y = 332).
"""
from pathlib import Path

W, H = 1200, 624
TOP, BOX_H, GAP = 60, 56, 12
WP = {1: ("#e8f6ee", "#2e9e62", "#14522f"), 2: ("#fdf0e2", "#e08a2c", "#7a4208"),
      3: ("#e7effa", "#3f78c0", "#173a6b"), 4: ("#f1e8fa", "#8a56c2", "#45206e")}
MODELS = [  # (D4.5 entry, name, WP, line 2, reads the scenario)
    ("#2", "Transponder ⟨A,R,E,F,P⟩", 3, "A part: link constraints · P part: power demands", True),
    ("#3", "Resource-aware scheduler", 1, "reads access and sunlight windows", True),
    ("#4–5", "Fault tree and error model", 2, "same swarm · gives contact success probabilities", True),
    ("#7", "Routing under uncertainty (LSS, QL)", 3, "reads the contact plan with probabilities", True),
    ("#8", "LoRaWAN direct-to-satellite IoT", 3, "reads coverage of the fishing area", True),
    ("#9", "BPv7 grammar, fuzzing µD3TN", 3, "reads the contact plan (ION format)", True),
    ("#10–11", "Attack trees", 2, "security view of one spacecraft", False),
    ("#1", "Probabilistic counter", 2, "on-board hardware at bit level", False),
]
n = len(MODELS)
BOT = TOP + n * BOX_H + (n - 1) * GAP
MID = (TOP + BOT) / 2
o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" '
     'font-family="Helvetica, Arial, sans-serif">',
     '<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">'
     '<path d="M0,0 L10,5 L0,10 z" fill="#4a5568"/></marker></defs>',
     f'<rect width="{W}" height="{H}" fill="white"/>']


def head(x, w, text):
    o.append(f'<text x="{x + w / 2}" y="38" text-anchor="middle" font-size="13" font-weight="bold" '
             f'letter-spacing="1.5" fill="#4a5568">{text}</text>')


def lines(x, y, items, size=14, fill="#333", step=24, weight="normal"):
    for i, t in enumerate(items):
        o.append(f'<text x="{x}" y="{y + i * step}" font-size="{size}" fill="{fill}" font-weight="{weight}">{t}</text>')


head(20, 260, "ONE MISSION SCENARIO")
head(340, 260, "THE HUB (D4.5 #6)")
head(720, 460, "MODELS OF THE MOTS LIBRARY (D4.5)")

# scenario
o.append(f'<rect x="20" y="{TOP}" width="260" height="{BOT - TOP}" rx="10" fill="#fff8e6" stroke="#d9a441" stroke-width="2"/>')
lines(40, TOP + 36, ["SARE swarm"], 19, "#7a5200", weight="bold")
lines(40, TOP + 66, ["maritime surveillance,", "with INVAP and CONAE"], 13, "#7a5200", 19)
lines(40, TOP + 136, ["Space segment"], 15, "#7a5200", weight="bold")
lines(40, TOP + 160, ["3 X-band SAR satellites", "550 km Sun-synchronous", "formations ST2, ST8, CT8"], 14, "#5a4a2a")
lines(40, TOP + 262, ["Ground segment"], 15, "#7a5200", weight="bold")
lines(40, TOP + 286, ["CETT (Córdoba)", "Tolhuin (Tierra del Fuego)"], 14, "#5a4a2a")
lines(40, TOP + 364, ["Area of interest"], 15, "#7a5200", weight="bold")
lines(40, TOP + 388, ["Argentina's fishing area"], 14, "#5a4a2a")
lines(40, TOP + 442, ["Link constraints"], 15, "#7a5200", weight="bold")
lines(40, TOP + 466, ["range, elevation mask,", "Earth occlusion"], 14, "#5a4a2a")

# hub
o.append(f'<rect x="340" y="{TOP}" width="260" height="{BOT - TOP}" rx="10" fill="#0f766e" stroke="#0b5a54" stroke-width="2"/>')
lines(360, TOP + 36, ["Contact Plan Designer"], 19, "white", weight="bold")
lines(360, TOP + 66, ["open source, web app and library"], 13, "#d5efec")
subs = [("Contact plan", "satellite–station, ISL, SAR access"), ("Access windows", "per satellite and target"),
        ("Sunlight windows", "per satellite"), ("Geometry", "ranges, coverage, 3D scene"),
        ("Exports", "ION · HDTN · TVR · STK reports")]
sy, sh, sg = TOP + 96, 68, 16
for i, (a, b) in enumerate(subs):
    y = sy + i * (sh + sg)
    o.append(f'<rect x="360" y="{y}" width="220" height="{sh}" rx="7" fill="white"/>')
    lines(374, y + 28, [a], 15, "#0b5a54", weight="bold")
    lines(374, y + 50, [b], 12.5, "#35504d")

# arrows
o.append(f'<line x1="280" y1="{MID}" x2="338" y2="{MID}" stroke="#4a5568" stroke-width="2.5" marker-end="url(#a)"/>')
rows = [TOP + i * (BOX_H + GAP) + BOX_H / 2 for i in range(n)]
fed = [y for y, m in zip(rows, MODELS) if m[4]]
o.append(f'<line x1="600" y1="{MID}" x2="660" y2="{MID}" stroke="#4a5568" stroke-width="2.5"/>')
o.append(f'<line x1="660" y1="{fed[0]}" x2="660" y2="{fed[-1]}" stroke="#4a5568" stroke-width="2.5"/>')
for y in fed:
    o.append(f'<line x1="660" y1="{y}" x2="718" y2="{y}" stroke="#4a5568" stroke-width="2.5" marker-end="url(#a)"/>')

# models
for (num, name, wp, sub, _), yc in zip(MODELS, rows):
    bg, st, tx = WP[wp]
    y = yc - BOX_H / 2
    o.append(f'<rect x="720" y="{y}" width="460" height="{BOX_H}" rx="8" fill="{bg}" stroke="{st}" stroke-width="2"/>')
    o.append(f'<text x="736" y="{y + 24}" font-size="15" font-weight="bold" fill="{tx}">{name}</text>')
    o.append(f'<text x="736" y="{y + 44}" font-size="12.5" fill="{tx}">{sub}</text>')
    o.append(f'<text x="1166" y="{y + 24}" text-anchor="end" font-size="12.5" font-weight="bold" fill="{tx}">{num} · WP{wp}</text>')
o.append('</svg>')
Path(__file__).with_name("architecture.svg").write_text("\n".join(o), encoding="utf-8")
