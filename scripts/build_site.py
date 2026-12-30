#!/usr/bin/env python3
"""Turn data/truecoach_export.json into data/workouts.js, the file the site reads.

Emitted as `window.WORKOUTS = {...}` rather than a .json fetched at runtime so the
site opens straight from Finder (file:// blocks fetch of local JSON — a plain
double-click has to work, that is the whole point of this build).

Run after every refresh:  python3 scripts/build_site.py
"""
import json
import re
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
export = json.loads((ROOT / "data" / "truecoach_export.json").read_text())

# --- blocks with no linked exercise ------------------------------------------
# The coach links exercises only on circuit blocks; a single-movement block
# ("BB Bench press", 3 sets of 8-6-6) has nothing linked and carries the movement
# in its NAME. Without this, ~a quarter of the programme would show no video.
# export_truecoach.js resolves these in the browser against the full library;
# this applies the recorded mapping so it also works from an older export.
# Idempotent: anything already resolved is left alone.
res_path = ROOT / "data" / "name_resolution.json"
resolution = json.loads(res_path.read_text())["map"] if res_path.exists() else {}


def norm(s):
    return "".join(c if c.isalnum() else " " for c in str(s or "").lower()).split()


resolved, unresolved = 0, []
by_norm = {tuple(norm(k)): v for k, v in resolution.items()}
for w in export["workouts"]:
    for item in w["items"]:
        if item["exercises"]:
            continue
        hit = by_norm.get(tuple(norm(item["name"])))
        if not hit:
            unresolved.append(f"{w['key']} {item['letter']}: {item['name']}")
            continue
        item["exercises"] = [hit["id"]]
        item["matched_by_name"] = True
        export["exercises"].setdefault(hit["id"], {
            "id": hit["id"], "name": hit["name"], "url": hit["url"],
            "youtube_id": hit["url"].rsplit("/", 1)[-1].split("?")[0],
        })
        resolved += 1
export["exercise_count"] = len(export["exercises"])

# --- corrections to the coach's source data ----------------------------------
# TrueCoach occasionally has a mistake (a missing rep count, a typo). Fixing it in
# data/workouts.js would be undone by the next build, and fixing it in the export
# would be undone by the next refresh — so corrections live in their own file and
# are re-applied here every time.
#
# A correction that no longer matches is an ERROR, not a shrug: it means the text
# moved and the fix is silently doing nothing. See CLAUDE.md, "verify the edit
# landed".
corr_path = ROOT / "data" / "corrections.json"
corrections = json.loads(corr_path.read_text())["lines"] if corr_path.exists() else []

applied, redundant, failed = 0, [], []
for c in corrections:
    workout = next((w for w in export["workouts"] if w["key"] == c["workout"]), None)
    item = next((i for i in workout["items"] if i["letter"] == c["block"]), None) if workout else None
    if item is None:
        failed.append(f"{c['workout']} {c['block']}: no such workout/block")
        continue
    lines = item["info"].split("\n")
    hit = False
    for n, line in enumerate(lines):
        if line.strip() == c["line"].strip():
            lines[n] = line.replace(c["line"].strip(), c["to"])
            hit = True
            break
    if hit:
        item["info"] = "\n".join(lines)
        item["corrected"] = True
        applied += 1
    elif any(l.strip() == c["to"].strip() for l in lines):
        redundant.append(f"{c['workout']} {c['block']}: \"{c['to']}\" — TrueCoach now matches; delete this correction")
    else:
        failed.append(f"{c['workout']} {c['block']}: no line matching \"{c['line']}\"")

videos = ROOT / "videos"
thumbs = ROOT / "thumbs"
previews = ROOT / "previews"

# The looping WebP previews are what the site actually shows on every card, and
# unlike videos/ they ARE published — so a missing one is a real gap, not a
# local-only detail.
missing_video, missing_thumb, missing_preview = [], [], []
for ex in export["exercises"].values():
    ex["has_local_video"] = (videos / f"{ex['id']}.mp4").exists()
    ex["has_local_thumb"] = (thumbs / f"{ex['id']}.jpg").exists()
    ex["has_preview"] = (previews / f"{ex['id']}.webp").exists()
    if not ex["has_preview"]:
        missing_preview.append(ex["name"])
    if not ex["has_local_video"]:
        missing_video.append(ex["name"])
    elif not ex["has_local_thumb"]:
        missing_thumb.append(ex["name"])

# --- block numbers -------------------------------------------------------------
# Blocks numbered differently from TrueCoach — block 9 is really the reset that
# opens the cycle, so it is block 0 (data/block_numbers.json). After the
# corrections above, which address TrueCoach's keys; before everything that
# records a key (the exercise index below, and Cokiletics, built from this file).
renumber = {int(k): v for k, v in
            json.loads((ROOT / "data" / "block_numbers.json").read_text())["renumber"].items()}
for w in export["workouts"]:
    if w["block"] in renumber:
        old_key, n = w["key"], renumber[w["block"]]
        w["block"], w["key"] = n, f"{n}.{w['variant']}"
        if old_key not in w["title"]:
            raise SystemExit(f"renumber: title {w['title']!r} does not carry its key {old_key}")
        w["title"] = w["title"].replace(old_key, w["key"])
export["workouts"].sort(key=lambda w: (w["block"], w["variant"]))
if len({w["key"] for w in export["workouts"]}) != len(export["workouts"]):
    raise SystemExit("data/block_numbers.json made two workouts share a key")

# Which workouts use each exercise — powers the exercise index.
used_in = {}
for w in export["workouts"]:
    ids = set(w["warmup_exercises"]) | set(w["cooldown_exercises"])
    for item in w["items"]:
        ids.update(item["exercises"])
    for i in ids:
        used_in.setdefault(i, []).append(w["key"])
for i, keys in used_in.items():
    if i in export["exercises"]:
        export["exercises"][i]["used_in"] = sorted(
            keys, key=lambda k: (int(k.split(".")[0]), int(k.split(".")[1]))
        )
for ex in export["exercises"].values():
    ex.setdefault("used_in", [])

# --- spelling slips in the coach's text ----------------------------------------
# data/corrections.json "spellings": fixed wherever they appear in a name or a
# note. After the name matching above (it compares the coach's original text),
# before the casing. One that matches nothing stops the build: see the file.
spellings = json.loads(corr_path.read_text()).get("spellings", []) if corr_path.exists() else []
spelt = {sp["from"]: 0 for sp in spellings}
TEXT_KEYS = {"name", "info", "title", "warmup", "cooldown", "notes"}


def respell(node, key=None):
    if isinstance(node, dict):
        return {k: respell(v, k) for k, v in node.items()}
    if isinstance(node, list):
        return [respell(v, key) for v in node]
    if isinstance(node, str) and key in TEXT_KEYS:
        for sp in spellings:
            n = len(re.findall(re.escape(sp["from"]), node, flags=re.I))
            if n:
                spelt[sp["from"]] += n
                node = re.sub(re.escape(sp["from"]), sp["to"], node, flags=re.I)
    return node


export = respell(export)
never = [f for f, n in spelt.items() if not n]
if never:
    raise SystemExit(f"spellings in data/corrections.json that match nothing — remove them: {never}")

# --- one consistent case ------------------------------------------------------
# Sentence case for every name and the coach's notes (Javier, 13 Sep 2026) —
# rules in scripts/casing.py. Last, after the corrections and the name matching
# above, which both compare against the coach's original text. CAPITALS ONLY:
# a string whose wording changed stops the build.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import casing  # noqa: E402


def cased(old, new, where):
    if old is not None and old.lower() != new.lower():
        raise SystemExit(f"casing changed more than capitals in {where}: {old!r} -> {new!r}")
    return new


for ex in export["exercises"].values():
    ex["name"] = cased(ex["name"], casing.name(ex["name"]), f"exercise {ex['id']}")
for w in export["workouts"]:
    for item in w["items"]:
        item["name"] = cased(item["name"], casing.name(item["name"]), f"{w['key']} {item['letter']} name")
        item["info"] = cased(item["info"], casing.notes(item["info"]), f"{w['key']} {item['letter']} notes")
    for field in ("warmup", "cooldown"):
        if w.get(field):
            w[field] = cased(w[field], casing.notes(w[field]), f"{w['key']} {field}")

# --- one way to write time ----------------------------------------------------
# 45 sec · 2 min · 1:30 min, in names and notes too (Javier, 14 Sep 2026) —
# rules in scripts/units.py. After casing; stops the build if a number changes.
import units  # noqa: E402

for ex in export["exercises"].values():
    ex["name"] = units.text(ex["name"])
for w in export["workouts"]:
    for item in w["items"]:
        item["name"] = units.text(item["name"])
        item["info"] = units.text(item["info"])
    for field in ("warmup", "cooldown"):
        if w.get(field):
            w[field] = units.text(w[field])

out = ROOT / "data" / "workouts.js"
out.write_text(
    "/* Generated by scripts/build_site.py — do not edit by hand.\n"
    "   Regenerate after a TrueCoach refresh. */\n"
    "window.WORKOUTS = "
    + json.dumps(export, ensure_ascii=False, indent=1)
    + ";\n"
)

print(f"wrote {out.relative_to(ROOT)}")
if applied:
    print(f"  corrections applied to the coach's data: {applied}")
for r in redundant:
    print(f"  correction no longer needed — {r}")
if failed:
    print("  !! CORRECTIONS THAT DID NOT APPLY:")
    for f in failed:
        print(f"       {f}")
    raise SystemExit("a correction in data/corrections.json no longer matches — fix or remove it")
if resolved:
    print(f"  unlinked blocks matched to a library exercise by name: {resolved}")
if unresolved:
    print(f"  !! BLOCKS WITH NO VIDEO ({len(unresolved)}):")
    for u in unresolved:
        print(f"       {u}")
    print("     → add them to data/name_resolution.json")
print(f"  {export['workout_count']} workouts, {export['exercise_count']} exercises")
if units.changes:
    pairs = sorted({(a, b) for a, b in units.changes})
    print(f"  time written as sec / min in {len(units.changes)} strings ({len(pairs)} distinct):")
    for a, b in pairs:
        for la, lb in zip(a.split("\n"), b.split("\n")):
            if la != lb:
                print(f"       {la.strip()!r} → {lb.strip()!r}")
if casing.lowered:
    print(f"  sentence case lowered {len(casing.lowered)} capitalised words — a proper noun among them "
          f"belongs in PROPER in scripts/casing.py:")
    print("       " + ", ".join(sorted(casing.lowered)))
print(f"  local videos: {export['exercise_count'] - len(missing_video)}/{export['exercise_count']}")
print(f"  published previews: {export['exercise_count'] - len(missing_preview)}/{export['exercise_count']}")
if missing_preview:
    print(f"  !! {len(missing_preview)} exercises have no preview — run scripts/make_previews.py")
    for n in missing_preview[:5]:
        print(f"       {n}")
if missing_video:
    print(f"  NO LOCAL VIDEO ({len(missing_video)}): " + ", ".join(missing_video[:12]))
    print("  → these fall back to YouTube in the site. Re-run scripts/download_videos.sh")
if missing_thumb:
    print(f"  no poster frame ({len(missing_thumb)}): " + ", ".join(missing_thumb[:8]))
