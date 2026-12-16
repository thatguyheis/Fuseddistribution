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

## Pronunciation update (2026-12-04)

Only text to speech changed; everything else is the first V3.2 release.
- `tools/c1994_pronounce.json`: ANACS is said "Annicks" (like Xanax, never spelled out; ANACS left the safe list), Lutes is said "Loots" (rhymes with flutes). Confirmed as voiced, so the speech gate accepts how Whisper spells them: Weinman, Adolph, Eakins, Willess, Stuart, Houdon, Pittsfield.
- `tools/c1994_video_v2.py`: lot numbers are read as whole numbers. "Lot 601" is voiced "Lot six hundred and one", "Lot 216" "Lot two hundred and sixteen" (was "six oh one", "two sixteen"). Keep digits in lots.json and on screen. Re-voice any line with a lot number that has not been posted yet.
- `docs/VIDEO-SOP-v3.2.md` section 2: number example updated to match.

## Asset IDs, hooks and formats update (2026-12-16)

Release name: **C1994 v3.2, asset IDs and hooks update, 2026-12-16**. The tools are unchanged from the 2026-12-04 release; only documents were added, in `docs/2026-12-16/`.

- `00-READ-ME-FIRST.md`: start here, reading order and which rule wins.
- `01-ASSET-IDS-AND-FINAL-VERSIONS.md`: new naming scheme. Every delivered video gets a version (`<slug>_v1.mp4`, then `_v2`), never overwrite a delivered file, only the final take sits in the audio folder (others go to `rejected/` as `seg-NN_rejectedN.wav`), approved means sent to Buffer. Follow this from now on.
- `02-HOOKS-AND-SHORT-VIDEO-SOURCE-OF-TRUTH.md`: how to write hooks and short video scripts for Coins & Auctions (and the separate Fused tech brand; the two never mix).
- `03-FORMATS.md`: every format in use with length, opening, ending and the SOP that rules it.
- `VIDEO-SOP-v3.2-SECTION-11-ASSET-IDS.md`: the same naming rule as written into the SOP.
- `SHORTS-TO-LONGFORM.md`: how short reels are turned into 13 minute YouTube "Vault Files" videos (reference; those renders are made on the studio machine).
- `skills/content-principles/`: a Claude Code skill (by Remy Gaskell, security scanned 2026-12-16, plain Markdown, no code). To use it in Claude Code, copy the folder to `~/.claude/skills/content-principles/`.

The record tools named in file 01 (`c1994_final_manifest.py` and the cleanup tools) run on the studio machine, which holds the Buffer history. On this workstation, follow the naming rules; the studio machine records what was posted.
