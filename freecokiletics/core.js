/* Cokiletics — the shared core the screens are built on: state, the plan
 * calendar, formatting, the top bar and menu, the install card, the sync
 * badge. Screens live in views/*.js and register on App.views; app.js is the
 * router and boot. Load order: ui → store → timer → runner → core → views →
 * app. The runner (runner.js) owns a session once it starts.
 *
 * Everything a screen needs is on window.App; a view file takes local
 * aliases at the top (`var S = App.S, esc = App.esc …`) so its body reads
 * like plain code. State that more than one screen writes lives on App.S —
 * never in a module-local variable, which the other files cannot see.
 */
window.App = (function () {
  "use strict";
  var P = window.PROGRAMME;
  var esc = UI.esc;

  /* Shared, mutable, in one place. */
  var S = {
    me: null,               // the signed-in user, from Store.user()
    PLAN: null,             // the person's plan row, or null before it is loaded / exists
    WEEKS: [],              // PLAN expanded to one entry per week — what the app reads
    recoveryMode: false,    // true from a reset link until the new password is saved
    prevHash: "#/", curHash: "#/",   // for "Back" on screens reachable from two places
    installEvt: null,       // Android/desktop Chrome's beforeinstallprompt, if it fired
    memberFor: null,        // account id the server confirmed as a Cokiletics member (db/006)
    weekSwipe: 0,           // Home: how the next week render arrives (-1 / 1 / "seamless"), cleared at once
    doneSeen: null,         // Home: the last "what is done" answer, { user, from, byWeek } — painted at once next time
  };

  /* Francesco's names for the phases, by block. Block 0 is his reset — TrueCoach's
     block 9, renumbered by the build because it opens the cycle (Javier, 21 Sep
     2026); 8 is the peak. A block beyond these (10 and
     on, when he writes it) simply has no phase label until he gives it one. */
  var PHASE = { 0: "Reset", 1: "Base", 2: "Base", 3: "Base", 4: "Strength", 5: "Strength", 6: "Strength",
                7: "Power", 8: "Power" };
  /* The blocks come from the PROGRAMME, never from a list typed here: block
     10 arrives with the next TrueCoach export and has to reach the plan
     editor with no code change. The default lengths are Javier's (12 Sep
     2026): three weeks on the strength blocks and block 8, two elsewhere. */
  var DEFAULT_WEEKS = { 4: 3, 5: 3, 6: 3, 8: 3 };
  function programmeBlocks() {
    var seen = {}, out = [];
    P.sessions.forEach(function (s) { if (!seen[s.block]) { seen[s.block] = true; out.push(s.block); } });
    return out.sort(function (a, b) { return a - b; });
  }
  function defaultWeeks(block) { return DEFAULT_WEEKS[block] || 2; }
  /* A plan's blocks, completed with any block the programme has gained since
     the plan was saved, so a new block can be given a length rather than
     silently never appearing in the calendar. */
  function planBlocks(plan) {
    var blocks = (plan && plan.blocks ? plan.blocks : []).map(function (b) { return { block: b.block, weeks: b.weeks }; });
    programmeBlocks().forEach(function (n) {
      if (!blocks.some(function (b) { return b.block === n; })) blocks.push({ block: n, weeks: defaultWeeks(n) });
    });
    // In the plan's OWN order: sorting by number here and saving moved block 0
    // from the end of a plan to its front and shifted every week after it.
    return blocks;
  }
  function buildWeeks(plan) {
    var out = [], d = new Date(plan.start_date + "T00:00:00");
    (plan.blocks || []).forEach(function (b) {
      for (var i = 0; i < b.weeks; i++) {
        out.push({ start: isoDate(d), block: b.block, phase: PHASE[b.block] || "",
                   week_of_block: i + 1, weeks_in_block: b.weeks });
        d.setDate(d.getDate() + 7);
      }
    });
    return out;
  }
  function planEnd() { var last = S.WEEKS[S.WEEKS.length - 1]; var d = new Date(last.start + "T00:00:00"); d.setDate(d.getDate() + 6); return d; }

  var app = document.getElementById("app");
  /* Each screen's <h1> is its name; announcing it once per paint is what a
     screen reader needs after a navigation. Watching the container means a
     new screen is covered without remembering to call anything. The runner
     paints inside its own child and announces its own steps. */
  new MutationObserver(function () {
    var h = app.querySelector("h1");
    if (h) UI.announce(h.textContent);
  }).observe(app, { childList: true });

  /* Every screen takes a ticket when it starts drawing. A screen that waited on
     the network checks its ticket before painting and gives up if a newer
     screen started meanwhile. Without this, a slow Home painted over a newer
     screen — which is how a password-reset link ended on the plan instead of
     "Choose a new password" (11 Sep 2026). Any new async view must do the same. */
  var screen = 0;
  function ticket() { return ++screen; }
  function stale(t) { return t !== screen; }

  /* Read-only description of a movement or a block. The runner has its own
     copies tuned for a live session; these are the quiet, at-a-glance versions.
     Never invent a number here — only restate what the programme says. */
  function previewUrl(id) {
    // ?v= is the file's content version (build_freeco.py preview_v): a rebuilt
    // preview is a new address, so the offline copy fetches it again (offline.js).
    var e = P.exercises[id];
    return e && e.has_preview ? "../previews/" + id + ".webp" + (e.preview_v ? "?v=" + e.preview_v : "") : "";
  }
  function repsLabel(e) {
    if (e.amount != null) return e.amount + " " + e.unit;                 // cardio: 500 m, 16/12 cal
    if (e.reps === "MAX") return "Max";
    if (e.holds && e.seconds) return e.holds + " × " + dur(e.seconds);
    if (e.seconds) return dur(e.seconds) + (e.per_side ? " / side" : "");
    if (e.reps != null) return e.reps + (e.per_side ? " / side" : "");
    return "";
  }
  /* Time as the app writes it (Javier, 14 Sep 2026): under a minute "45 sec",
     whole minutes "2 min", anything else "1:30 min" — never 90 sec, 1.5 min,
     1½ min or a quote mark. The coach's text gets the same rule at build time
     (scripts/units.py). Running clocks stay digital with no unit. */
  function dur(sec) {
    sec = Math.round(+sec || 0);
    if (sec < 60) return sec + " sec";
    if (sec % 60 === 0) return sec / 60 + " min";
    return Math.floor(sec / 60) + ":" + pad2(sec % 60) + " min";
  }
  // What a screen reader says instead of "1:30 min": "1 minute 30 seconds".
  function durSpoken(sec) {
    sec = Math.round(+sec || 0);
    var m = Math.floor(sec / 60), s = sec % 60, out = [];
    if (m) out.push(m + (m === 1 ? " minute" : " minutes"));
    if (s || !m) out.push(s + (s === 1 ? " second" : " seconds"));
    return out.join(" ");
  }
  // Markup: the short form on screen, the spoken form for a screen reader.
  function durHTML(sec) {
    return '<span aria-hidden="true">' + UI.esc(dur(sec)) + '</span><span class="sr-only">' + UI.esc(durSpoken(sec)) + "</span>";
  }
  /* A coach's cue — the text after "*" in a name or note, up to the next
     " + " movement — shown in orange without the "*" (Javier, 14 Sep 2026:
     "orange on both sites, no italic"). cueHTML is for markup; cueText is for
     attributes and plain text (aria-label, the preview's name), where the
     "*" is simply dropped. The reference site's app.js has the same rule. */
  function cueHTML(text) {
    return String(text == null ? "" : text).split("\n").map(function (line) {
      var i = line.indexOf("*");
      if (i === -1) return UI.esc(line);
      var before = line.slice(0, i).replace(/\s+$/, ""), rest = line.slice(i + 1);
      var j = rest.indexOf(" + ");
      var cue = (j === -1 ? rest : rest.slice(0, j)).trim();
      return UI.esc(before) + (before ? " " : "") + '<span class="cue">' + UI.esc(cue) + "</span>" +
        (j === -1 ? "" : cueHTML(rest.slice(j)));
    }).join("\n");
  }
  function cueText(text) { return String(text == null ? "" : text).replace(/\s*\*\s*/g, " ").trim(); }
  function restLabel(sec) { return sec ? "Rest " + dur(sec) : ""; }
  function restHTML(sec) { return sec ? "Rest " + durHTML(sec) : ""; }
  function blockCount(b) {
    if (b.kind === "intervals") return intervalsLabel(b);
    return b.kind === "tabata" ? b.cycles + " × " + dur(b.work_seconds) : b.rounds + " rounds";
  }
  /* A cardio day's timed part, in one line (data/cardio.json, built into
     "intervals" blocks by build_freeco.py): "12 min", "AMRAP 4 min × 5",
     "EMOM 30 min", "5 rounds × 5 stations". */
  function intervalsLabel(b) {
    var work = b.phases.filter(function (p) { return p.kind === "work"; });
    if (b.format === "amrap") return "AMRAP " + dur(work[0].sec) + (b.sets > 1 ? " × " + b.sets : "");
    if (b.format === "emom") return "EMOM " + work.length + " min";
    if (b.format === "stations") return work.length / b.exercises.length + " rounds × " + b.exercises.length + " stations";
    if (b.format === "circuit") return b.rounds + " rounds · " + dur(b.seconds);
    return dur(b.seconds);
  }

  // ---------------------------------------------------------------- dates
  var MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  function fmt(iso) { var d = new Date(iso + "T00:00:00"); return d.getDate() + " " + MONTHS[d.getMonth()]; }
  function fmtRange(startIso) {
    var a = new Date(startIso + "T00:00:00"), b = new Date(a); b.setDate(a.getDate() + 6);
    return a.getDate() + (a.getMonth() === b.getMonth() ? "–" + b.getDate() + " " + MONTHS[a.getMonth()]
      : " " + MONTHS[a.getMonth()] + " – " + b.getDate() + " " + MONTHS[b.getMonth()]);
  }
  // <input type="date"> / <input type="time"> values <-> ISO timestamps, local time.
  function pad2(n) { return String(n).padStart(2, "0"); }
  function dateVal(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function timeVal(d) { return pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }
  /* Built by hand, never toLocale*String: that hands order, separators and
     12- vs 24-hour to the phone's locale, so the same workout read "06:30 PM"
     on one device and "18:30" on another. Javier's formats (12 Sep 2026):
     24-hour time, and "Fri 11 Sep ’26" — the apostrophe stands for the
     dropped century. */
  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function hhmm(iso) { var d = new Date(iso); return pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }
  function dayDate(iso) {
    var d = new Date(iso);
    return WEEKDAYS[d.getDay()] + " " + d.getDate() + " " + MONTHS[d.getMonth()] + " ’" + String(d.getFullYear()).slice(-2);
  }
  /* A length in whole minutes, "52 min": the one way a workout's duration is
     written on History, the record, Social and the celebration. */
  function minutes(sec) { return Math.round(sec / 60) + " min"; }
  /* A calendar week (its Monday, ISO) in words: History's headings. */
  function weekLabel(startIso) {
    var now = mondayOf(today()), last = new Date(now); last.setDate(now.getDate() - 7);
    if (startIso === isoDate(now)) return "This week";
    if (startIso === isoDate(last)) return "Last week";
    var y = new Date(startIso + "T00:00:00").getFullYear();
    return "Week of " + fmtRange(startIso) + (y !== now.getFullYear() ? " ’" + String(y).slice(-2) : "");
  }
  function today() { var d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function isoDate(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function mondayOf(d) { var x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
  function nextMonday() { var x = mondayOf(today()); if (x < today()) x.setDate(x.getDate() + 7); return x; }

  /* Shared by "Mark as done" and "Save times": date + two times → ISO, with
     the checks a tired person at 10pm needs. */
  function timesFrom(dateStr, startStr, endStr) {
    if (!dateStr || !startStr || !endStr) return { error: "Fill in the date, start and end." };
    var a = new Date(dateStr + "T" + startStr), b = new Date(dateStr + "T" + endStr), now = new Date();
    if (isNaN(a) || isNaN(b)) return { error: "Fill in the date, start and end." };
    // Past midnight (23:30 to 00:20): it ended the next day, when that makes a session of 6 hours or less.
    if (b <= a && b.getTime() + 864e5 - a.getTime() <= 6 * 36e5) b = new Date(b.getTime() + 864e5);
    if (b <= a) return { error: "End has to be after start." };
    if (a > now) return { error: "That start time is in the future." };
    if (b > now) return { error: "That end time is in the future." };
    // A mistyped year (1990, 0026) filed a workout where no screen could show it.
    if (now - a > 366 * 864e5) return { error: "Check the date: it is more than a year back." };
    return { start: a.toISOString(), end: b.toISOString(), seconds: Math.round((b - a) / 1000) };
  }
  /* A typed weight or count, one rule for every box (runner, record, cardio):
     digits with an optional decimal comma or point, nothing else. "abc",
     "-5", "1e9" and "1.234,5" are not numbers and are left out (null), never
     half-read; nobody loads more than 999. */
  function kg(v) {
    v = String(v == null ? "" : v).trim().replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(v)) return null;
    return Math.min(999, Math.round(parseFloat(v) * 100) / 100);
  }
  function count(v) {
    v = String(v == null ? "" : v).trim();
    return /^\d+$/.test(v) ? Math.min(999, parseInt(v, 10)) : null;
  }
  // What to say when the network, not the app, is the problem ("Failed to fetch" is the browser's own wording).
  function netMessage(err) {
    var m = (err && err.message) || "";
    if (!navigator.onLine) return "You’re offline.";
    return !m || isNetworkError(err) ? "Couldn’t reach the server." : m;
  }
  function isNetworkError(err) {
    return !navigator.onLine || /failed to fetch|load failed|networkerror|network request/i.test((err && err.message) || "");
  }

  // ---------------------------------------------------------------- schedule
  function weekFor(dateObj) {
    var W = S.WEEKS, t = isoDate(dateObj);
    for (var i = 0; i < W.length; i++) {
      var w = W[i], a = new Date(w.start + "T00:00:00"), b = new Date(a); b.setDate(a.getDate() + 7);
      if (dateObj >= a && dateObj < b) return { week: w, index: i, status: "now" };
    }
    if (!W.length) return { week: null, index: -1, status: "none" };
    if (t < W[0].start) return { week: W[0], index: 0, status: "upcoming" };
    return { week: null, index: -1, status: "after" };
  }
  function sessionsFor(block) { return P.sessions.filter(function (s) { return s.block === block; }); }
  /* A plan session ("1.1") or a cardio day ("cardio-puyol", data/cardio.json).
     Both have the same shape, so every screen that shows or runs one works
     for both; s.kind === "cardio" is how the few that differ tell them apart. */
  function sessionByKey(k) {
    return P.sessions.find(function (s) { return s.key === k; }) ||
      (P.cardio || []).find(function (s) { return s.key === k; }) ||
      (P.spin || []).find(function (s) { return s.key === k; });       // spin rides are cardio days too (views/spin.js)
  }
  function isCardio(s) { return !!s && s.kind === "cardio"; }
  /* A cardio day's whole length, optional core included (build_freeco.py
     estimate, rounded to 5 min): one line on the list, part by part on its own
     screen. Kept apart from the WOD's format ("AMRAP 30 min") — side by side
     they read as a range ("30 · ~55 min"). */
  function estimateShort(s) { return s && s.estimate ? "About " + s.estimate.minutes + " min in all, core included" : ""; }
  /* How hard a cardio day is, 1–5 (data/cardio.json, spin.json): five
     dumbbells, the first n in the accent, the rest faint — and the word, so it
     is never told by colour alone. */
  var INTENSITY = ["Easy", "Moderate", "Hard", "Very hard", "All out"];
  function intensityHTML(s) {
    if (!s || !s.intensity) return "";
    var n = s.intensity, word = INTENSITY[n - 1], icons = "";
    for (var i = 1; i <= 5; i++) icons += '<span class="' + (i <= n ? "intensity__on" : "intensity__off") + '">' + ICONS.dumbbell + "</span>";
    return '<p class="intensity" role="img" aria-label="Intensity ' + n + " of 5: " + word + '">' +
      '<span class="intensity__icons">' + icons + "</span>" + '<span class="intensity__word">' + word + "</span></p>";
  }
  // Part by part: "Mobility ~5 min · … · WOD 30 min · …" — "~" marks a part with no clock.
  function estimateLong(s) {
    if (!s || !s.estimate) return "";
    return "About " + s.estimate.minutes + " min in all: " + s.estimate.parts.map(function (p) {
      return p.name + " " + (p.estimated ? "~" : "") + p.minutes + " min" + (p.optional ? " (optional)" : "");
    }).join(" · ") + ". “~” is our estimate: that part has no clock.";
  }
  /* The coach's own words above a warm-up, the same box in a running session
     and on the session's screen: a darker well with a small label saying
     whose words they are. */
  function coachNote(text) {
    return text ? '<div class="note"><span class="note__by">Coach</span>' + UI.esc(text) + "</div>" : "";
  }
  // The small line above a session's title, wherever it is shown in full.
  function sessionKicker(s) {
    return isCardio(s) ? "Cardio day · " + s.wod.format : s ? "Block " + s.block + " · day " + s.variant : "Workout";
  }
  /* What a workout WAS, in a few words, for lists (History): "Block 6 · day 1",
     "Cardio day", "Spin ride". */
  function sessionKind(s) {
    return !s ? "" : s.spin ? "Spin ride" : isCardio(s) ? "Cardio day" : "Block " + s.block + " · day " + s.variant;
  }
  /* The two states of a workout, in the same words everywhere (Javier,
     29 Dec 2026): finished is "Done ✓", not finished is "Stopped early". */
  /* The two explanations a first-time user asked for (user test, 30 Dec 2026;
     wording approved by Javier): what earns points, and the gym's short words.
     A link anywhere — helpLink("points" | "words") — opens its sheet; one
     listener for all of them, below. Change a rule in points.js → change it here. */
  var HELP = {
    points: { link: "How points work", title: "How points work", html:
      '<ul class="help-list">' +
        "<li><span>Finish a workout</span><b>100</b></li>" +
        "<li><span>Faster than last time on the same session</span><b>+25</b></li>" +
        "<li><span>Heavier than ever on a movement</span><b>+10 each</b></li>" +
        "<li><span>Both days of a week done, and +10 more for each week in a row</span><b>+50</b></li>" +
        "<li><span>Your 10th, 25th, 50th and 100th workout</span><b>+100, +250, +500, +1,000</b></li>" +
        "<li><span>Stopped early: part of the 100, no extras</span><b></b></li>" +
      "</ul>" +
      '<p class="dim">Ten levels, from Tomás Pina at 0 to Messi at 16,000.</p>' },
    words: { link: "Words used", title: "Words used", html:
      '<dl class="help-words">' +
        "<dt>AMRAP</dt><dd>As many rounds as possible in the time</dd>" +
        "<dt>EMOM</dt><dd>Every minute on the minute</dd>" +
        "<dt>WOD</dt><dd>Workout of the day, the main part</dd>" +
        "<dt>BB · DB · KB</dt><dd>Barbell · dumbbell · kettlebell</dd>" +
        "<dt>TRX</dt><dd>Suspension straps</dd>" +
        "<dt>Bw</dt><dd>Bodyweight</dd>" +
        "<dt>RIR</dt><dd>Reps in reserve: how many more you could have done</dd>" +
        "<dt>Zone 1 to 5</dt><dd>How hard your heart works: 1 easy, 5 all out</dd>" +
      "</dl>" },
  };
  function helpLink(k) {
    return '<button class="textlink help-link" type="button" data-help="' + k + '" aria-haspopup="dialog">' + HELP[k].link + "</button>";
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-help]"), h = b && HELP[b.getAttribute("data-help")];
    if (h) UI.info({ title: h.title, html: h.html, ok: "Got it" });
  });
  var DONE = "Done ✓", STOPPED = "Stopped early";
  // Is this workout the session in progress on this phone?
  function running(id) { var p = window.Runner && Runner.pending(); return !!(p && p.workoutId === id); }
  // What a workout is, in the app's three words (History's rows and the record's top line).
  function statusText(w) { return w.finished_at ? DONE : running(w.id) ? "In progress" : STOPPED; }
  /* Deleting a workout that is still running ends the session too. Resumed
     after its row was deleted, every set it logged was refused by the server
     and lost, with the end screen saying "15 sets". */
  function deleteWorkout(id) {
    if (running(id)) Runner.forget();
    return Store.deleteWorkout(id);
  }
  /* A WOD's score as text, from the workout's `score` (db/012): the burpee
     AMRAP's burpees set by set, an AMRAP's rounds + reps. "" when there is none. */
  function scoreText(b, score) {
    var sc = score && b && score[b.letter];
    if (!sc || !sc.length || !b.score) return "";
    return b.score.kind === "rounds_reps"
      ? sc.map(function (x) { return ((x && x.rounds) || 0) + " rounds + " + ((x && x.reps) || 0) + " reps"; }).join(" · ")
      // A set never reached is a dash (older saves hold a null there).
      : sc.map(function (x) { return x && x.reps != null ? x.reps : "–"; }).join(" · ") + " " + String(b.score.label || "reps").toLowerCase();
  }
  // A whole session's score: its WOD block's.
  function sessionScore(s, score) {
    var b = s && (s.blocks || []).find(function (x) { return x.score; });
    return scoreText(b, score);
  }
  // "Workout 1.1", "Puyol" — or the bare key for one no longer in the programme.
  function sessionTitle(k) { var s = sessionByKey(k); return s ? s.title : "Workout " + k; }
  /* A cardio day is filed under the calendar week it was done in — not a plan
     week, since it belongs to no block. Plan weeks start on Mondays too, so it
     lands on the week screen it was done in (Home's "Extra" line). */
  function cardioWeek(d) { return isoDate(mondayOf(d)); }
  /* How far back a session can still be caught up: Home's "Still open" list
     looks this many weeks behind (views/home.js), and a session started from
     a week that far back still counts for THAT week. Javier trains one
     session one week and three the next (12 Sep 2026), so a session left over
     from a week or two ago is one he will make up; older than that is history. */
  var CATCH_UP_WEEKS = 3;
  /* The week a workout is filed under (Javier, 28 Dec 2026: "if I do a workout
     from an old period such as 1.1 while I'm on period 6, it won't appear on
     this week"). A workout belongs to the week it is DONE in, where the week
     screen lists it — as one of the week's two days, or as an extra line.
     The one exception is the week asked for by the card it was started from
     (`asked`, the ?w= on the link), and only when that is a real choice about
     the plan: this session is one of that week's two, and the week is not
     further back than the catch-up window — so doing next week's session
     early, or making up last week's, still marks that week. Anything older is
     simply a workout done today. */
  function fileWeek(s, asked, when) {
    var d = when || today(), wf = weekFor(d);
    var doneIn = !isCardio(s) && wf.status === "now" ? wf.week.start : cardioWeek(d);
    if (!asked || isCardio(s) || !s) return doneIn;
    var w = S.WEEKS.find(function (x) { return x.start === asked; });
    if (!w || w.block !== s.block) return doneIn;
    var earliest = mondayOf(d); earliest.setDate(earliest.getDate() - 7 * CATCH_UP_WEEKS);
    return asked >= isoDate(earliest) ? asked : doneIn;
  }

  // ---------------------------------------------------------------- chrome
  function topbar(title, back, menu) {
    return '<div class="topbar">' +
      // `back` can come from the URL hash: escape it like any other value.
      (back ? '<a class="btn btn--quiet btn--sm" href="' + esc(back) + '">' + ICONS.chevronLeft + "Back</a>" : '<div class="row"><span class="logo">' + ICONS.bicep + '</span><b>Cokiletics</b></div>') +
      '<div class="row">' +
        '<span class="faint" id="sync" style="font-size:12px"></span>' +
        // Social (views/social.js): icon and word, and a dot when a friend did something new.
        // user-group, picked by Javier over the football (18 Sep 2026): friends first.
        (menu ? '<a class="social-link" id="social-link" href="#/social">' + ICONS.userGroup +
                '<span class="social-link__label">Social</span><span class="social-link__dot" hidden></span></a>' : "") +
        (menu ? '<button class="iconbtn iconbtn--line" id="menu-btn" type="button" aria-label="Menu" ' +
                'aria-expanded="false" aria-controls="menu">' + ICONS.bars + '</button>' : "") +
      "</div>" +
      // Inside .topbar, which is position:relative — so the panel anchors to
      // the bar and cannot drift off the right edge on a narrow phone.
      (menu ? menuPanel() : "") +
      "</div>" +
      (title ? '<h1 class="page-title">' + esc(title) + "</h1>" : "");
  }

  /* Everything that is not "do today's session" lives in here. It used to be
     five full-width buttons under the day cards, which pushed the one thing
     the screen is for off the top of a phone. */
  function menuPanel() {
    return '<div class="menu" id="menu" hidden>' +
      '<a class="menu__item" href="#/plan">Plan · all weeks</a>' +
      '<a class="menu__item" href="#/cardio">Cardio days</a>' +
      '<a class="menu__item" href="#/history">History</a>' +
      '<a class="menu__item" href="../">Programme reference ↗</a>' +
      '<div class="menu__sep"></div>' +
      switchItem("theme", ICONS.moon, "Dark mode", Theme.current() === "dark") +
      switchItem("sound", ICONS.volumeHigh, "Sound", !Sound.muted()) +
      // How much is saved for offline (offline.js keeps it current).
      '<div class="menu__note" id="offline-note"' + (offlineText() ? "" : " hidden") + ">" + UI.esc(offlineText()) + "</div>" +
      '<div class="menu__sep"></div>' +
      '<button class="menu__item" type="button" id="cp">Change password</button>' +
      '<button class="menu__item" type="button" id="out">Sign out</button>' +
      "</div>";
  }
  function offlineText() { return window.Offline ? window.Offline.label() : ""; }
  /* A setting in the menu is a switch that shows its CURRENT state (Javier,
     24 Oct 2026: the old items named the action instead — "Mute sound"
     beside a crossed-out speaker while sound was on — and read backwards).
     Fixed icon and label; the switch and its "On" / "Off" say the state, so
     it never rests on colour alone; role="switch" + aria-checked say it to a
     screen reader. Both remembered on this phone (Theme, Sound.muted). */
  function switchItem(id, icon, label, on) {
    return '<button class="menu__item menu__item--icon menu__item--switch" type="button" role="switch" id="' + id + '" aria-checked="' + on + '">' +
      '<span class="menu__icon">' + icon + '</span><span class="grow">' + label + "</span>" +
      '<span class="switch__state">' + (on ? "On" : "Off") + '</span><span class="switch" aria-hidden="true"><i></i></span></button>';
  }
  function setSwitch(el, on) {
    el.setAttribute("aria-checked", String(on));
    el.querySelector(".switch__state").textContent = on ? "On" : "Off";
  }
  function closeMenu() {
    var btn = document.getElementById("menu-btn"), panel = document.getElementById("menu");
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
  /* The document-level listeners are installed ONCE, not per render. Home is
     re-rendered every time you come back to it, so binding them per render
     piled up a new pair on every visit, each holding a panel that had already
     been thrown away. Look the elements up at event time instead. */
  document.addEventListener("click", function (e) {
    var btn = document.getElementById("menu-btn"), panel = document.getElementById("menu");
    if (!btn || !panel) return;
    if (btn.contains(e.target)) { // the button itself toggles
      var willOpen = panel.hidden;
      panel.hidden = !willOpen;
      btn.setAttribute("aria-expanded", String(willOpen));
      return;
    }
    var theme = e.target.closest && e.target.closest("#theme");
    if (theme) {
      setSwitch(theme, Theme.toggle() === "dark");     // the menu stays open so the switch is seen
      return;
    }
    var sound = e.target.closest && e.target.closest("#sound");
    if (sound) {
      var muted = Sound.toggleMuted();
      if (!muted) Sound.introCount();                   // turned on: one soft blip says so
      setSwitch(sound, !muted);
      return;
    }
    // Picking an item closes it too, and so does a tap anywhere outside.
    closeMenu();
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeMenu(); });

  function renderSetup() {
    ticket();
    app.innerHTML = topbar() + '<div class="stack"><h1>Not configured</h1>' +
      '<p class="dim">config.js has no Supabase URL and key yet. Fill them in and reload.</p></div>';
  }

  /* A read that failed or timed out. Every screen that waits on the server
     shows this instead of sitting on "Loading…": what went wrong in plain
     words, and one button that tries again. bindRetry(fn) wires it. */
  /* A screen showing a copy kept on this phone (Store.savedAt) says so, with
     when, and offers Retry: "Offline · as of 18:40", or with the day when it
     is not today. bindRetry wires the button like loadError's. */
  function savedNotice(at, label) {
    if (!at) return "";
    var A = window.App, today = new Date().toDateString() === new Date(at).toDateString();
    return '<div class="notice" role="status"><span>Offline · ' + UI.esc(label || "as of") + " " +
      (today ? "" : UI.esc(A.dayDate(at)) + ", ") + UI.esc(A.hhmm(at)) +
      '</span><button class="btn btn--quiet btn--sm" type="button" id="retry">Retry</button></div>';
  }
  function loadError(err) {
    var msg = netMessage(err);
    return '<div class="card stack load-error" role="alert"><p><b>Couldn’t load this.</b></p>' +
      '<p class="dim">' + esc(msg) + "</p>" +
      '<button class="btn btn--primary btn--block" type="button" id="retry">Try again</button></div>';
  }
  function bindRetry(retry) {
    var b = document.getElementById("retry");
    if (b) b.addEventListener("click", function () { b.disabled = true; b.textContent = "Loading…"; retry(); });
  }

  // ---------------------------------------------------------------- add to home screen
  /* iPhone has no way for a site to install itself — only Android / desktop
     Chrome fire `beforeinstallprompt`. So: the real prompt where it exists,
     step-by-step help (with the icons you actually tap) everywhere else.
     Hidden once the app is running from the home screen. */
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); S.installEvt = e; });
  window.addEventListener("appinstalled", function () { S.installEvt = null; });
  function isInstalled() { return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; }
  function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); }
  var INSTALL_HIDE = "freeco.installHidden";
  function installHidden() { try { return !!localStorage.getItem(INSTALL_HIDE); } catch (e) { return false; } }

  function installCard() {
    if (isInstalled() || installHidden()) return "";
    return '<div class="card install-card">' +
      '<div><b>Put Cokiletics on your home screen</b>' +
      '<p class="dim">Opens full-screen, like an app, and works with no signal.</p></div>' +
      '<div class="install-card__actions"><button class="btn btn--primary" id="inst">Add to home screen</button>' +
      '<button class="btn btn--quiet" id="inst-x">Not now</button></div></div>';
  }
  function bindInstall() {
    var b = document.getElementById("inst");
    if (b) b.addEventListener("click", installFlow);
    var x = document.getElementById("inst-x");
    if (x) x.addEventListener("click", function () { try { localStorage.setItem(INSTALL_HIDE, "1"); } catch (e) {} App.route(); });
    var h = document.getElementById("inst-help");
    if (h) h.addEventListener("click", installFlow);
  }
  function installFlow() {
    if (S.installEvt) {                                   // Android / desktop Chrome: the real prompt
      S.installEvt.prompt();
      S.installEvt.userChoice.finally(function () { S.installEvt = null; App.route(); });
      return;
    }
    var chromeIOS = /CriOS/i.test(navigator.userAgent);
    var step = function (n, html) { return '<li><span class="step__n">' + n + "</span><span>" + html + "</span></li>"; };
    var steps = isIOS()
      ? step(1, "Tap <b>Share</b> " + '<span class="inline-icon">' + ICONS.share + "</span> " +
          (chromeIOS ? "— top right, inside the address bar." : "— at the bottom of the screen.")) +
        step(2, "Scroll down and tap <b>Add to Home Screen</b> " + '<span class="inline-icon">' + ICONS.addSquare + "</span>") +
        step(3, "Tap <b>Add</b>. From now on, open Cokiletics from that icon.")
      : step(1, "Open your browser’s menu.") +
        step(2, "Choose <b>Install app</b> or <b>Add to Home screen</b>.") +
        step(3, "Open Cokiletics from the new icon.");
    UI.info({ title: "Add to your home screen", ok: "Got it",
      html: '<ol class="steps">' + steps + "</ol>" +
        '<p class="faint" style="font-size:13px">Your browser has to do this part — a website can’t add itself on iPhone.</p>' });
  }

  // ---------------------------------------------------------------- sync badge
  function syncBadge() {
    var el = document.getElementById("sync"); if (!el) return;
    var n = Store.pending();
    el.textContent = !navigator.onLine ? (n ? "Offline · " + n + " to sync" : "Offline") : n ? n + " to sync…" : "";
  }
  Store.onQueue(syncBadge);
  window.addEventListener("online", syncBadge);
  window.addEventListener("offline", syncBadge);

  return {
    S: S, P: P, PHASE: PHASE, esc: esc, app: app,
    views: {},                 // filled by views/*.js
    route: null,               // set by app.js
    planBlocks: planBlocks, buildWeeks: buildWeeks, planEnd: planEnd,
    ticket: ticket, stale: stale,
    previewUrl: previewUrl, repsLabel: repsLabel, restLabel: restLabel, restHTML: restHTML, blockCount: blockCount,
    dur: dur, durHTML: durHTML, cueHTML: cueHTML, cueText: cueText,
    fmt: fmt, fmtRange: fmtRange, dateVal: dateVal, timeVal: timeVal, hhmm: hhmm, minutes: minutes, weekLabel: weekLabel, coachNote: coachNote, sessionKind: sessionKind, DONE: DONE, STOPPED: STOPPED, running: running, isNetworkError: isNetworkError, statusText: statusText, deleteWorkout: deleteWorkout, helpLink: helpLink, kg: kg, count: count, netMessage: netMessage, scoreText: scoreText, sessionScore: sessionScore,
    dayDate: dayDate, today: today, isoDate: isoDate, mondayOf: mondayOf, nextMonday: nextMonday, timesFrom: timesFrom,
    weekFor: weekFor, sessionsFor: sessionsFor, sessionByKey: sessionByKey, isCardio: isCardio, estimateShort: estimateShort, estimateLong: estimateLong, intensityHTML: intensityHTML, cardioWeek: cardioWeek, fileWeek: fileWeek, sessionKicker: sessionKicker, CATCH_UP_WEEKS: CATCH_UP_WEEKS, sessionTitle: sessionTitle,
    intervalsLabel: intervalsLabel,
    topbar: topbar, renderSetup: renderSetup, loadError: loadError, bindRetry: bindRetry, savedNotice: savedNotice,
    isInstalled: isInstalled, installCard: installCard, bindInstall: bindInstall, syncBadge: syncBadge,
  };
})();
