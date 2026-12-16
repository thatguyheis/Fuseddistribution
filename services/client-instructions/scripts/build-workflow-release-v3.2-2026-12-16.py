"""Create the C1994 v3.2 asset IDs and hooks update (2026-12-16): the live 2026-12-04 archive, tools unchanged,
plus documents only. Usage: build-workflow-release-v3.2-2026-12-16.py <live.zip> <coin_project> <output.zip>"""
import argparse
import hashlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

service = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("live_zip", type=Path)
parser.add_argument("coin_project", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
coin = args.coin_project
handoff = coin / "handoff/chatgpt-2026-12-16"
skill = Path.home() / ".claude/skills"
LIVE_SHA = "7be6035bf524577f2678f6110db95c4383fcd47baf47f206cffa3608e1d08b87"
if hashlib.sha256(args.live_zip.read_bytes()).hexdigest() != LIVE_SHA:
    raise SystemExit("live zip is not the 2026-12-04 release")
with ZipFile(args.live_zip) as live:
    contents = {n: live.read(n) for n in live.namelist()}
sop = (coin / "COINS-SINCE-1994-VIDEO-SOP-v3.2.md").read_text()
section = sop[sop.index("## 11. Asset IDs"):]
d = "docs/2026-12-16/"
added = {
    "START-HERE.md": (service / "workflow/START-HERE-v3.2-2026-12-16.md").read_bytes(),
    d + "VIDEO-SOP-v3.2-SECTION-11-ASSET-IDS.md": ("# From COINS-SINCE-1994-VIDEO-SOP-v3.2.md (2026-12-16)\n\n" + section).encode(),
    d + "SHORTS-TO-LONGFORM.md": (skill / "shorts-to-longform/SKILL.md").read_bytes(),
}
for name in ["00-READ-ME-FIRST.md", "01-ASSET-IDS-AND-FINAL-VERSIONS.md", "02-HOOKS-AND-SHORT-VIDEO-SOURCE-OF-TRUTH.md", "03-FORMATS.md"]:
    added[d + name] = (handoff / name).read_bytes()
for name in ["SKILL.md", "README.md", "PROVENANCE.md"]:
    added[d + "skills/content-principles/" + name] = (skill / "content-principles" / name).read_bytes()
contents.update(added)
with ZipFile(args.output, "x") as archive:
    for name, data in contents.items():
        info = ZipInfo(name)
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        archive.writestr(info, data, compress_type=ZIP_DEFLATED)
print(hashlib.sha256(args.output.read_bytes()).hexdigest())
