"""Run the packaged V3.2 renderer, speech gate and checks against this workstation's auction project."""
import argparse
import os
from functools import lru_cache
from pathlib import Path
import shutil
import sys

import c1994_video_v3_2 as tool
from PIL import ImageFont

ACTIONS = ("check-env", "lint", "saytest", "speech", "speech-ok", "assets", "stills", "check", "review", "select", "render", "qa")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=ACTIONS)
    parser.add_argument("args", nargs="*", help="lint/assets: <auction-id> <lot> [scenes.json]; saytest/speech: <auction-id> [lot ...]; "
                        "speech-ok: <auction-id> <lot> <seg> [seg ...]; others: <scenes.json> [more]")
    parser.add_argument("--project", type=Path, default=Path.cwd())
    opts = parser.parse_args()
    project = opts.project.resolve()
    v3, v2 = tool.v3, tool.v2
    tool.BASE = v3.BASE = v2.BASE = project
    v2.REPO = project.parent
    v2.VIDEO = project.parent / "video"
    v2.CHATTERBOX_PY = os.environ.get("C1994_CHATTERBOX_PY", v2.CHATTERBOX_PY)
    tool._install()
    if not Path(v3.HN).is_file():
        @lru_cache(maxsize=256)
        def portable_font(size, face="regular"):
            name = "DejaVuSans-Bold.ttf" if face in ("bold", "medium") else "DejaVuSans.ttf"
            return ImageFont.truetype(name, max(6, int(size)))
        v3.font = portable_font
    for face in v3.FACE:
        v3.font(32, face)
    for binary in ("ffmpeg", "ffprobe"):
        if not shutil.which(binary):
            sys.exit(f"{binary} is missing in this environment")
    a = opts.args
    if opts.action == "check-env":
        voice = "found" if Path(v2.CHATTERBOX_PY).is_file() else "NOT FOUND (set C1994_CHATTERBOX_PY for saytest)"
        print(f"V{tool.VERSION} renderer, checks, fonts, FFmpeg and FFprobe passed. Chatterbox python {voice}. "
              f"Pronunciation file: {v2.PRONOUNCE_FILE}. Auction project: {project}")
        return
    need2 = {"lint": "<auction-id> <lot>", "assets": "<auction-id> <lot>", "speech-ok": "<auction-id> <lot> <seg>"}
    if opts.action in need2 and len(a) < (3 if opts.action == "speech-ok" else 2):
        parser.error(f"{opts.action} needs {need2[opts.action]}")
    if not a:
        parser.error("missing arguments")
    if opts.action == "lint":
        cfg = v2.load(a[0])
        lot = next(l for l in cfg["lots"] if str(l["lot"]) == str(a[1]))
        err, warn, info = tool.lint_v32(cfg, lot)
        tool.v31.print_report({"errors": err, "warnings": warn}, "lint")
        sys.exit(1 if err else 0)
    if opts.action == "saytest":
        tool.cmd_saytest(a[0], a[1:])
    elif opts.action == "speech":
        sys.exit(tool.cmd_speech(a[0], a[1:]))
    elif opts.action == "speech-ok":
        tool.cmd_speech_ok(a[0], a[1], a[2:])
    elif opts.action == "assets":
        tool.v31.cmd_assets(a[0], a[1], a[2] if len(a) > 2 else None)
    elif opts.action == "stills":
        v3.cmd_stills(a[0], a[1:] or ["1", "5", "10"])
    elif opts.action == "check":
        sys.exit(tool.cmd_check(a[0]))
    elif opts.action == "review":
        tool.cmd_review(a)
    elif opts.action == "select":
        tool.v31.cmd_select(a[0])
    elif opts.action == "render":
        sys.exit(tool.cmd_render(a[0]))
    elif opts.action == "qa":
        sys.exit(tool.cmd_qa(a[0]))


if __name__ == "__main__":
    main()
