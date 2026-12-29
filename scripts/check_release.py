#!/usr/bin/env python3
"""Checks that what is about to be published hangs together. There is no build
step to catch these, and each one has gone wrong by hand at least once.

    python3 scripts/check_release.py                 # against origin/main
    python3 scripts/check_release.py --base <sha>    # against another commit
    python3 scripts/check_release.py --build         # also rebuild the programme

1. Every file the app's page loads is in the service worker's SHELL, and every
   SHELL file exists. A file missing from SHELL works online and is absent in
   the gym; a SHELL file that does not exist fails the whole precache.
2. CACHE in freecokiletics/sw.js changed if any SHELL file changed since the
   base. Without the bump a phone keeps serving the old files.
3. --build: freecokiletics/data/programme.js is what scripts/build_freeco.py
   writes from the data as it stands (a source edited without a rebuild).

Exit 1 with the reason on any failure. `npm test` runs 1 and 2; `npm run check`
runs all three and then the tests.
"""
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / "freecokiletics"
problems = []


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True)


def shell_and_cache(text):
    m = re.search(r"const SHELL = \[(.*?)\];", text, re.S)
    c = re.search(r'const CACHE = "([^"]+)";', text)
    if not m or not c:
        sys.exit("check_release: could not read SHELL or CACHE in freecokiletics/sw.js")
    body = re.sub(r"//[^\n]*", "", m.group(1))
    return re.findall(r'"([^"]+)"', body), c.group(1)


sw_text = (APP / "sw.js").read_text()
shell, cache = shell_and_cache(sw_text)
shell_paths = set()
for u in shell:
    if u == "./":
        continue
    p = (APP / u).resolve()
    shell_paths.add(p)
    if not p.is_file():
        problems.append(f"sw.js SHELL lists {u}, which does not exist")

# 1. what the page loads
html = (APP / "index.html").read_text()
for ref in re.findall(r'(?:src|href)="([^"#?]+)', html):
    if re.match(r"^(https?:|data:|mailto:)", ref) or ref in ("./", "."):
        continue
    p = (APP / ref).resolve()
    if p.is_file() and p not in shell_paths and p.suffix in (".js", ".css", ".woff2", ".webmanifest", ".svg", ".png"):
        problems.append(f"index.html loads {ref}, which is not in sw.js SHELL (it would be missing offline)")

# 2. CACHE bumped when the shell changed
base = "origin/main"
if "--base" in sys.argv:
    base = sys.argv[sys.argv.index("--base") + 1]
old_sw = git("show", f"{base}:freecokiletics/sw.js")
if old_sw.returncode == 0:
    _, old_cache = shell_and_cache(old_sw.stdout)
    changed = git("diff", "--name-only", base, "--").stdout.split("\n")
    touched = [f for f in changed if f and (ROOT / f).resolve() in shell_paths]
    if touched and old_cache == cache:
        problems.append(f'CACHE is still "{cache}" but these cached files changed since {base}: '
                        + ", ".join(touched[:6]) + (" …" if len(touched) > 6 else "")
                        + ". Bump CACHE in freecokiletics/sw.js.")
else:
    print(f"check_release: no {base} to compare with — CACHE bump not checked")

# 3. the generated programme is current
if "--build" in sys.argv:
    r = subprocess.run([sys.executable, "scripts/build_freeco.py"], cwd=ROOT, capture_output=True, text=True)
    if r.returncode != 0:
        problems.append("scripts/build_freeco.py failed:\n" + (r.stdout + r.stderr)[-800:])
    elif git("diff", "--quiet", "--", "freecokiletics/data/programme.js").returncode != 0:
        problems.append("freecokiletics/data/programme.js was out of date. It has been rebuilt: "
                        "look at the change, bump CACHE and commit it.")

if problems:
    print("check_release: " + str(len(problems)) + " problem(s)")
    for p in problems:
        print("  - " + p)
    sys.exit(1)
print(f"check_release: ok ({cache}, {len(shell_paths)} cached files)")
