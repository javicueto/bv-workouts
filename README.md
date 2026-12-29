# Francesco’s Beach Volleyball Workouts — local copy of the TrueCoach programme

A single static page listing the training programme (workouts 0.1 → 8.2) with every
exercise video stored locally. Opens straight from Finder, works with no internet.

**On this Mac:** double-click `index.html` — opens instantly, works offline, plays the
downloaded videos.

**On your phone:** <https://javicueto.github.io/bv-workouts/> — password protected.
The published version streams the videos from YouTube instead of shipping them.

## What is in it

- 18 workouts, two per block (0.1, 0.2 … 8.1, 8.2), newest block first. Block 0 is
  Francesco’s reset — TrueCoach numbers it 9; `data/block_numbers.json` renumbers it
- Each workout: warm-up, then blocks A–F with the coach's instructions as written
- 168 exercises with a video each, downloaded to `videos/` — no signal needed in the gym
- An exercise index with search, showing which workouts each movement appears in

The prevention routine and the volley warm-up are deliberately excluded — the site
only carries the numbered programme.

Each numbered workout is assigned six to eight times with identical content, so the
site shows one entry per number, keeping the most recent version plus the date range
it was active.

## Cardio days

Besides Francesco's plan, Cokiletics has six conditioning routines to pick whenever you want one
(☰ → Cardio days). Each is the usual mobility warm-up, a Stairmaster warm-up, a WOD, an easy cooldown and an optional core
circuit, and each is named after a football legend. The WODs are Javier's own and five CrossFit
benchmark workouts, adapted to a controlled Zone 3 day with no running; the app shows each one as
published and what this version changes. They live in `freecokiletics/data/cardio.json`, and
`scripts/build_freeco.py` builds them into the app.

## Spin rides

Guided rides for a home Schwinn IC8 (☰ → Cardio days → Spin rides): seated and standing, flats and
climbs, with the IC8's resistance level and a cadence for every part, and a coach's voice, bells and
beeps at each change. Each ride is one audio track that the screen follows, so the cues can keep
going with another app in front or the phone locked. Rides are written in
`freecokiletics/data/spin.json`; `scripts/build_spin.py` makes the tracks (ElevenLabs voice), then
`scripts/build_freeco.py` adds them to the app.

## Refreshing it when the coach adds new workouts

Roughly every five weeks a new block appears. To pull it in:

1. Open <https://app.truecoach.co/client/workouts> in Chrome and log in.
2. Run `scripts/export_truecoach.js` in that tab — paste it into the DevTools console,
   or ask Claude to run it. It saves `truecoach_export.json` to Downloads.
3. Move that file to `data/truecoach_export.json`.
4. `./scripts/refresh.sh` — resolves the workouts, downloads only the new videos,
   rebuilds the page AND the app's programme, and bumps the app's cache version
   when the programme changed so phones pick it up.
5. Commit and push.

A new block reaches the app on its own: the plan editor lists every block the
programme has, and a plan saved before the block existed gets it added with a
default length the next time it is opened.

If `refresh.sh` reports **blocks with no video**, the coach used a movement name
that is not in the exercise library under that spelling. Add it to
`data/name_resolution.json` and run the refresh again.

If it reports a **FAILED download with `HTTP Error 403`**, that is YouTube
throttling, not a broken video — just run `./scripts/refresh.sh` again and it
usually succeeds on the second try. It only retries what is missing. A failed
download stops the refresh (the site is never rebuilt around a missing video).

## Fixing a mistake in the coach's data

TrueCoach sometimes has an error — a missing rep count, a typo. Do not edit
`data/workouts.js`: it is regenerated on every build and your change would vanish.
Add the fix to `data/corrections.json` instead, and it is re-applied every time:

```json
{ "workout": "8.2", "block": "B",
  "line": "Plyometric depth jump",
  "to": "8 Plyometric depth jump",
  "why": "TrueCoach omits the rep count; it is 8 reps." }
```

`line` must match an existing line exactly. If it stops matching — because the
coach edited that block — **the build fails** rather than quietly doing nothing.
If the coach fixes the mistake upstream, the build tells you the correction is
redundant so you can delete it.

Currently one correction is in place: the plyometric depth jump reps in 8.2.

Nothing is stored between runs and no TrueCoach password or token is ever written to
disk: the export script borrows the logged-in tab's own session.

## Layout

```
index.html            the site
app.js  styles.css    viewer and design
auth.js               password gate for the published site only
data/
  truecoach_export.json   raw export from TrueCoach (the source of truth)
  name_resolution.json    block name → exercise, for blocks the coach left unlinked
  corrections.json        fixes for mistakes in the coach's own data
  workouts.js             generated — what the page actually reads
previews/ <id>.webp   looping previews shown on every card — THESE are published
videos/  <id>.mp4     downloaded exercise videos — backup only, never published
thumbs/  <id>.jpg     poster frames — local only
shared/tokens.css     the ONE palette, type scale and spacing for both sites
fonts/                the two self-hosted typefaces
freecokiletics/       the training app (Cokiletics) — see its section below
  index.html  app.js  core.js  runner.js  views/   the app: router, shared state, a live session, one file per screen
  store.js  offline.js  points.js  timer.js  ui.js   data and upload queue, offline copies, points, clocks and sound, dialogs
  sw.js               service worker: what is cached, and the version (CACHE)
  data/               programme.js (generated) and the hand-written sources:
                      cardio.json, spin.json, programme_overrides.json, no_weight.json, one_side.json
  audio/              spin-ride tracks (generated by build_spin.py)
  db/                 the database migrations, in order
  vendor/             supabase-js, kept in the repo so the app needs no CDN
javiplan/             forwarding page from the app's old address — never delete
docs/                 written reviews
scripts/
  export_truecoach.js  run in the browser tab to refresh the data
  receive_export.py    optional: catches the export instead of using Downloads
  refresh.sh           export → download → previews → rebuild, in one command
  download_videos.sh   fetch missing videos + poster frames
  make_previews.py     turn new videos into looping previews
  build_site.py        export → data/workouts.js (casing.py and units.py tidy the coach's text)
  build_freeco.py      data/workouts.js + cardio + spin → the app's programme.js
  build_spin.py        a spin ride's audio track (voice, bells, beeps)
  check_release.py     cached-file list, version bump and generated programme all agree
  check_css.py         finds CSS that no page uses
  test_points.js  test_store_queue.js   Node tests: points, and the upload queue
  sweep_runner.js      paste in the app's console: every session screen at one phone size
  git-hooks/           refuse a commit that would publish an email address or a
                       private file, and run the tests before a push to main —
                       enable once per clone:
                       git config core.hooksPath scripts/git-hooks
tests/                browser tests of the training app (see Tests below)
logs/                 download logs
```

## One quirk worth knowing

The coach links exercise videos only on **circuit** blocks. A single-movement block
("BB Bench press · 3 sets of 8-6-6") has nothing linked — the movement is the block's
name. Roughly a quarter of the programme is like this, so the build matches those
names against the coach's exercise library to find the video. All 24 currently match.

One name, *heels elevated back squat*, exists three times in the library; the newest
was used. If that video ever looks like the wrong variation, change the id in
`data/name_resolution.json`.

## How it looks

Both the reference site and the app use the same look, picked on 12 Sep 2026
from two directions mocked up in `mockups/` (kept on Javier's Mac only — not in
the repo, not published): dark warm ground, a condensed
industrial face for anything you glance at, one signal orange. The fonts live in
`fonts/` rather than being loaded from Google — the app has to work in a gym
with no signal, and a CDN font is the one thing that would still need the
network. Two files, 76 KB, one per family.

## Cokiletics — the training app (/freecokiletics)

A phone app for actually doing the sessions: <https://javicueto.github.io/bv-workouts/freecokiletics/>

On screen it is **Cokiletics**; the folder, the URL and the database tables are
all still `freecokiletics` / `freeco_`, on purpose — renaming those would strand
home-screen icons and buy nothing.

It was called Javi Plan and lived at `/javiplan/` until 12 Sep 2026. That address
still works: it unregisters the old service worker, clears its caches and forwards
here, so a phone that had the old app installed doesn't get stuck on a dead copy.
Keep that page — deleting it strands any home-screen icon created before the rename.
On iPhone, add it to the home screen — in Chrome: Share (top right of the address
bar) → Add to Home Screen; in Safari: Share → Add to Home Screen. Open it from that
icon: it runs full-screen and keeps working with no signal. A normal Chrome tab on
iPhone cannot work offline.

**Forgot password** is on the sign-in screen. The email link opens in the phone’s
browser, not the installed app: set the new password there, then sign in from the
home-screen icon.

**How a session runs.** This week’s Day 1 / Day 2 are on the home screen. Tap one:
the warm-up is a grid of moving thumbnails; after that, each screen is one round
with every movement of that round on it (A1 + A2 together). Type the weight if
you want it kept, tap Done and the rest timer starts — a tone halfway, a double
beep at 10 seconds, then 3-2-1-go. Skip or +30 sec if needed. Blocks with no rest
written (core, shoulder) go straight to the next round with no timer. Tabata runs
itself: 8 × 20 sec work with 10 sec rests. The top of every screen shows which
part of the workout you are on and about how long is left; tapping the session’s
name opens the whole workout.

**Which week a workout counts for.** The week it is done in. A session that is
not one of that week’s two days (a cardio day, or an old session done again)
shows under them as an extra line. The exception is a session started from
another week’s card when that is a real choice about the plan: next week’s done
early, or one from the last three weeks made up now, counts for that week.

**What is saved.** Every set’s weight and reps, per session. Next time, last
time’s weight is pre-filled. If the gym has no signal, sets queue on the phone
and upload the next time it is online.

**The plan is per person.** Everyone who signs in builds their own: a start date
and a number of weeks for each block of the programme, edited in the app (Plan →
Edit). Two sessions a week, and the app works out the calendar from there. Javier's
is 21 Sep 2026 → 21 Feb 2027: block 0 (the reset) first, peaking on block 8 in
February. Nacho has his own account and picks his own lengths. Nobody sees anybody
else's plan; finished workouts show in the shared Social feed.

The fixed schedule that shipped first (`schedule.json`) is gone — the last copy
is kept in `_archive/` on Javier’s Drive, which is not part of the public repo.

**Where the data lives.** In the **Maky** Supabase project (the free plan allows
only two projects), in tables prefixed `freeco_`: workouts, sets and plans, the
members list, and the Social tables (names, reactions, comments). Row-level security means each account can only WRITE its own data.
Members can READ each other’s finished workouts and weights (that is what the
Social feed and the league are built from); plans stay private to each account.
Anonymous sessions are refused, and only accounts on the members list can use
Cokiletics at all (see *Letting a friend use Cokiletics* below). Schema history is in `freecokiletics/db/` —
migrations 001–003 still say `javiplan_` because that is what they did at the
time; 004 renames the tables. Never rewrite an applied migration.

**Rebuilding after the programme changes** (e.g. a new block from TrueCoach):

```bash
python3 scripts/build_freeco.py
```

It turns the coach’s free-text blocks into rounds, reps and rest times, and
**fails loudly** on anything it cannot read — fix those in
`freecokiletics/data/programme_overrides.json`. `refresh.sh` runs it for you and
bumps `CACHE` in `freecokiletics/sw.js` when the programme changed; run by hand,
bump it yourself or phones keep the old version (`npm test` and the pre-push
check refuse a change to a cached file without the bump).

**If the gym has no signal**, the app opens from the stored session and every
set goes to a queue on the phone that uploads when there is signal — on the
next open, when the app comes back to the front, and every half minute
meanwhile. Nothing is lost by finishing a session offline. Signing out warns
if anything is still waiting.

The migrations, in `freecokiletics/db/`:

| File | What it did |
|---|---|
| 001–003 | the first tables (named `javiplan_` at the time), hand-logged workouts, per-person plans |
| 004 | renamed everything to `freeco_` |
| 005 | a shape check on a plan’s blocks; dropped the unused `days_per_week` |
| 006, 007 | members-only, then hardened after Supabase’s security advisor (see the next section) |
| 008, 009 | Social: members read each other’s workouts; names, reactions, comments |
| 010 | block 0 allowed in a plan |
| 011 | every table’s API grants written down explicitly |
| 012 | cardio days: a workout’s kind and score; no block for cardio |
| 013 | heart-rate zones on a person’s plan (private, shown on spin rides) |

**Social.** Every member sees a feed of everyone’s finished workouts and what
they achieved, and can react or comment. Points are worked out from the workouts
themselves, never stored: a workout, a faster time, a heavier weight, a full week
(both of a block’s sessions), streaks and milestones. Ten levels, each named
after a footballer. The rules are in `freecokiletics/points.js`, with their own
test (`scripts/test_points.js`).

**Offline.** Once signed in, the app saves every preview and the latest workouts
on the phone by itself (☰ shows “Ready offline” when it is done), so sessions,
History and recent records open with no signal. YouTube links need a connection.

**Sound.** Timers beep and ring; the menu has a Sound switch, and the pause
screen has “Test” to repair the sound if the phone has silenced it. A diagnostic
page lives at `#/soundcheck` (address only, not in the menu).

## Letting a friend use Cokiletics

Cokiletics has been **invite-only since 12 Sep 2026**. Two people use it: Javier
and Nacho.

### Why it is closed the way it is

- **Accounts live in Maky’s account system** (the same Supabase project), and
  Maky has its own users. Switching sign-up off in Supabase’s settings would
  close Maky too — so don’t.
- **The “Create an account” button is only a button.** It is hidden now
  (`allowSignup: false` in `freecokiletics/config.js`), but the app’s connection
  key is public, so an account can still be made without it.
- **What actually keeps people out is a members list** in the database
  (`freeco_members`). Cokiletics only reads and saves data for accounts on it.
  Anyone else who signs in sees *“Not set up for Cokiletics”* with a Sign out
  button, and cannot see or save anything.

### Adding a friend

Ask Claude to do steps 1, 3 and 4 — it takes a few minutes.

1. **Turn sign-up on**: `allowSignup: true` in `freecokiletics/config.js`, bump
   `CACHE` in `freecokiletics/sw.js`, push.
2. **Your friend signs up**: they open
   <https://javicueto.github.io/bv-workouts/freecokiletics/>, tap **Create an
   account**, and choose their own email and password. No confirmation email
   is involved — the account works at once. Until step 3 they will see
   “Not set up for Cokiletics”; that is expected.
3. **Add them to the members list** — as the project owner, in the Supabase SQL
   editor for the Maky project:
   ```sql
   insert into public.freeco_members (user_id, note)
   select id, 'friend, added <date>' from auth.users where email = '<their email>';
   ```
4. **Turn sign-up off again**: `allowSignup: false`, bump `CACHE`, push.
5. **Your friend opens the app again** (from the home screen, twice if it was
   already open), sets up their plan, and starts. Their plan is private to
   them. Their finished workouts and weights are visible to the other members
   in Social — tell them so before they start.

### Tests

```
npm install            once per clone (test tooling only; the sites need nothing installed)
npx playwright install chromium     once per Mac
npm test               the release check, the two Node tests, the CSS check and the browser tests
npm run check          the same, after rebuilding the app's programme to prove it is current
```

`npm run check` is the one command to run before publishing after changing any
data file. `scripts/check_release.py` stops when a file the app loads is missing
from the service worker’s list, when cached files changed but `CACHE` in
`freecokiletics/sw.js` did not, or when `programme.js` is not what the build
writes.

The browser tests (`tests/*.spec.js`) open the real app in a phone-sized Chromium
against a stand-in server kept in the page (`tests/support/fake-supabase.js`), so
they need no password and write nothing to real data. They cover: Home and the
week; a plan session from Start to Save; which week a workout is filed under; a
Tabata’s sound cues and how loud each cue is on a phone speaker; a cardio session
and the whole-workout view; History and a workout’s record; the plan editor; sign
in and the members check; every session screen at four phone sizes; timers that pick up where
they were; the shared buttons and tap-target sizes; and automated accessibility
checks in both themes.

They run by themselves before every push to `main` (`scripts/git-hooks/pre-push`,
which stops the push if one fails) and again on GitHub after it
(`.github/workflows/tests.yml`).

### Removing someone, or checking who is in

```sql
-- who is a member
select u.email, m.note, m.added_at
from public.freeco_members m join auth.users u on u.id = m.user_id
order by m.added_at;

-- remove someone: their data stays, but they can no longer see or change it
delete from public.freeco_members
where user_id = (select id from auth.users where email = '<their email>');
```

Deleting their account in Supabase’s Authentication page removes their data as
well.

### Tell a friend before they start

- **A forgotten password cannot be reset by email yet.** Supabase’s built-in
  email service only delivers to members of the project’s team, and only two
  emails an hour. Until a custom email provider (SMTP) is set up in the Maky
  project’s Auth settings, a friend who forgets their password needs Javier to
  sort it out. Suggest they save it in their phone’s password manager.
- **Passwords are not checked against leaked-password lists.** Supabase offers
  that (HaveIBeenPwned) only on the Pro plan; Maky is on the Free plan.
- **Put it on the home screen** (Share → Add to Home Screen, in Chrome or
  Safari) and open it from there — that is what makes it work with no signal.

### Accounts in the system that are not members

Not everyone in Maky’s account list is a stranger: Maky’s own users (from May
2026) belong to Maky, and one account with Javier’s work email was created on
11 Sep 2026 while testing sign-up and password reset. None of these can use
Cokiletics, by design.

## Nacho's programme — archived

A separate hand-authored programme for Nacho lived at `/nacho/` from 8 to
12 Sep 2026. It didn't suit him and is archived on Javier’s Drive — not in
this repo, because it holds personal details and the repo is public. He follows the same programme as Javier instead,
through his own Freecokiletics account, with his own start date and block lengths.

## The published site

The same page is on GitHub Pages so it can be opened on a phone. Two differences
from the local copy, both deliberate:

- **The videos are not published.** They are the coach's, the repo is public, and
  they are already on YouTube — so tapping a card opens the YouTube player.
  `videos/` and `thumbs/` are in `.gitignore` and never leave this machine; they
  are the backup copy.
- **It asks for a password** (`auth.js`). The local `file://` copy never does.

### What the password actually protects

It is a curtain, not a lock. The repo is public, so anyone who reads the page
source can find `auth.js`, and `data/workouts.js` can be fetched directly. The
password is stored as a SHA-256 hash, so the plain word is not in the source, but
that only slows someone down — it does not stop them.

What it does do, which is what was wanted: someone who stumbles on the URL cannot
browse the workouts, and the site stays out of Google (`robots.txt` plus a
`noindex` meta tag).

If it ever needs to be genuinely private, the answer is a private repo with a host
that does real server-side auth — not more JavaScript.

### Changing the password

Hash the new one and replace `HASH` at the top of `auth.js`:

```bash
printf 'thenewpassword' | shasum -a 256
```

## The looping previews

Every card shows a short animated WebP of the exercise instead of a still frame,
so a glance tells you what the movement is without tapping anything. They loop
forever on their own — plain `<img>` tags, no video element and no JavaScript,
which is why they work everywhere including on a phone with autoplay locked down.

`scripts/make_previews.py` builds them from `videos/*.mp4` into `previews/*.webp`:
360px wide, 8 seconds at 12fps, taken from a third of the way into each clip
(exercise videos open with the setup; the reps are in the middle). About 210 KB
each, roughly 34 MB for all 168.

Unlike the videos, **previews are published** — they are the whole point of the
card. Tapping one swaps in the YouTube player, and the × closes it again.

```bash
python3 scripts/make_previews.py          # only builds what is missing or stale
python3 scripts/make_previews.py --force  # rebuild everything
```

Run it after downloading new videos, then re-run `scripts/build_site.py` so the
site knows the previews exist. `refresh.sh` does the whole chain.
