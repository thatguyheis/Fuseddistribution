# Coins & Auctions Since 1994 | V3.2 video workflow

V3.2 updates V3.1. Read `docs/VIDEO-SOP-v3.2.md` first: it is the one current SOP, and it wins over every other document in this release. `docs/V3-STYLE.md` has the visual device specs. `docs/IMPROVEMENT-REVIEW.md` explains why each V3.2 check exists. Keep this release in its own folder under the coin project and run every command from the coin project folder.

The checks are gates. `render` refuses to start while `check` reports errors, there is no override, and `render` runs `qa` itself when it finishes.

## Steps

1. **Environment.** `python "$release/tools/preview.py" check-env`. On Linux install FFmpeg, FFprobe and DejaVu Sans. If Chatterbox is not at the default path, set `C1994_CHATTERBOX_PY` to its python.
2. **Ideas (Gate 1).** Two hooks, one topic, two closing questions per lot, sourced facts only. The owner picks.
3. **Script.** Write it into `lots.json`, then run `python "$release/tools/preview.py" lint <auction-id> <lot>` and fix every ERROR. Write numbers as digits: the tool speaks them (years, BC dates, lot numbers, money, percentages). No dashes in voice lines. No hyphenated respellings.
4. **Risky words first.** `python "$release/tools/preview.py" saytest <auction-id> <lot>` voices new names and unconfirmed respellings once, alone. The owner listens. Approved respellings go in `tools/c1994_pronounce.json`.
5. **Voice and timings.** Use the voice workflow (`c1994_video_v2.py tts` then `whisper`).
6. **Speech gate.** `python "$release/tools/preview.py" speech <auction-id> <lot>`. For every flagged line, listen. If it sounds right: `python "$release/tools/preview.py" speech-ok <auction-id> <lot> <seg>`. If not, re-voice it (rename the old take `_rejectedN`).
7. **Scene plan.** Follow SOP section 4. New in V3.2: `cutouts` for coin disc boxes, `pcircles` for circles on moving photos, `focus` for detail zooms, `src` on any scene that shows a fact number.
8. **Check and review.** `python "$release/tools/preview.py" check path/to/scenes.json` until it prints `check: PASS`. Then `review` on every scenes file in the batch: `review.html` puts flagged audio and a contact sheet of every date, label and circle frame on one page.
9. **Selection (Gate 2).** `python "$release/tools/preview.py" select path/to/scenes.json`.
10. **Render.** `python "$release/tools/preview.py" render path/to/approved-scenes.json`. A qa FAIL exits with an error. Buffer upload is a separate step, for qa passed files only.

`examples/lot-851.json` and `examples/lot-870-v3.1.json` show the variety we want. Rendering the examples needs their original media.
