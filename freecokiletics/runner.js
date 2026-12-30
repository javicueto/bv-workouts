/* Session runner — walks one programme session screen by screen.
 *
 * One screen = one ROUND, not one exercise (Javier, 11 Sep 2026: "I don't want
 * to be swiping after every single exercise"):
 *
 *   warm-up      one screen: a grid of small moving thumbnails as reference,
 *                one tap on Done, nothing logged
 *   rounds block one screen per round with every movement of that round on it
 *                (A1 + A2 together). One tap on Done logs the whole round. Then a rest
 *                timer — only if the block states a rest, and never after the
 *                last round. Core/shoulder blocks with no rest written go
 *                straight to the next round with no timer.
 *   tabata       one timer-driven screen, 8 × 20″/10″, movements alternating
 *   intervals    a cardio day's timed part (data/cardio.json): warm-up and
 *                cooldown timers, an AMRAP with its rests, an EMOM, a station
 *                circuit — one screen, one clock, phase after phase
 *   done         summary
 *
 * Progress is saved after every step so a session survives the app being
 * killed; a version tag stops an old saved session from being resumed into a
 * newer step layout.
 */
window.Runner = (function () {
  var SAVE_KEY = "freeco.session";
  var STATE_VERSION = 2;
  var P = window.PROGRAMME;
  var state = null;
  var container = null;
  var onExit = null;
  var countdown = null;

  var esc = UI.esc;
  function preview(id) { return window.App.previewUrl(id); }     // versioned address, see offline.js

  // ---------------------------------------------------------------- steps
  function targetFor(e, round) {
    if (e.amount != null) return { n: e.amount, unit: e.unit };          // cardio: 500 m, 16/12 cal
    if (e.reps_per_round) return { n: e.reps_per_round[round - 1], unit: "reps" };
    if (e.holds) return { n: e.holds, unit: "× " + e.seconds + " sec hold" };
    if (e.seconds) return { n: e.seconds, unit: e.per_side ? "sec / side" : "sec", timed: true };
    if (e.reps === "MAX") return { n: "MAX", unit: "reps" };
    if (e.reps != null) return { n: e.reps, unit: e.per_side ? "/ side" : "reps" };
    return { n: "", unit: "" };
  }


  function buildSteps(session) {
    var steps = [], segments = [];
    if (session.warmup.exercises.length) {
      segments.push("W");
      steps.push({ kind: "warmup", seg: 0, text: session.warmup.text, exercises: session.warmup.exercises });
    }
    session.blocks.forEach(function (b) {
      var seg = segments.length; segments.push(b.letter);
      if (b.kind === "tabata") { steps.push({ kind: "tabata", seg: seg, block: b.letter, tabata: b }); return; }
      if (b.kind === "intervals") {
        steps.push({ kind: "intervals", seg: seg, block: b.letter, blockName: b.name, format: b.format,
          phases: b.phases, exercises: b.exercises, seconds: b.seconds, sets: b.sets, rounds: b.rounds,
          score: b.score || null, zone: b.zone || "", note: b.note || "", autostart: !!b.autostart,
          optional: !!b.optional, setIds: {} });
        return;
      }
      var rounds = b.rounds || 1;
      for (var r = 1; r <= rounds; r++) {
        steps.push({ kind: "round", seg: seg, block: b.letter, blockName: b.name, round: r, rounds: rounds,
          items: b.exercises.map(function (e, ix) {
            return { exercise: e, round: r, label: b.exercises.length > 1 ? b.letter + (ix + 1) : b.letter,
                     target: targetFor(e, r), note: e.note || null, setId: Store.uuid() };
          }) });
        if (r < rounds && b.rest_seconds > 0) {
          // What follows is read from the steps themselves (restBody), not stored here.
          steps.push({ kind: "rest", seg: seg, block: b.letter, seconds: b.rest_seconds });
        }
      }
    });
    steps.push({ kind: "done", seg: segments.length });
    return { steps: steps, segments: segments };
  }

  // ---------------------------------------------------------------- persistence
  function save() { if (state) localStorage.setItem(SAVE_KEY, JSON.stringify(state)); }
  function clear() { localStorage.removeItem(SAVE_KEY); localStorage.removeItem("freeco.timer"); state = null; }
  function pending() {
    try {
      var s = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
      return s && s.v === STATE_VERSION ? s : null;
    } catch (e) { return null; }
  }

  // ---------------------------------------------------------------- lifecycle
  function start(sessionKey, opts) {
    var session = window.App.sessionByKey(sessionKey);       // a plan session or a cardio day
    if (!session) throw new Error("no session " + sessionKey);
    var built = buildSteps(session);
    state = { v: STATE_VERSION, key: sessionKey, title: session.title, workoutId: Store.uuid(), userId: opts.userId,
      weekStart: opts.weekStart || null, startedAt: new Date().toISOString(), i: 0,
      steps: built.steps, segments: built.segments, last: opts.last || {}, logs: {},
      kind: session.kind === "cardio" ? "cardio" : "plan", scores: {}, lastScore: opts.lastScore || null,
      // Not written to the database yet. Opening a session just to look at it
      // used to create an "unfinished" workout every time; now the row only
      // appears once a round is actually logged (or the session is finished).
      workoutSaved: false };
    save();
  }
  function ensureWorkout() {
    if (state.workoutSaved !== false) return;       // undefined = older saved session, already written
    var session = window.App.sessionByKey(state.key);
    Store.saveWorkout({ id: state.workoutId, user_id: state.userId, session_key: state.key,
      block: session.block, kind: state.kind || "plan", week_start: state.weekStart, started_at: state.startedAt });
    state.workoutSaved = true; save();
  }
  function resume() { state = pending(); return !!state; }
  /* opts.countIn: play 3 · 2 · 1 · Go! first — a session just started, not a
     resumed one. Off by default, so anything else that mounts the runner
     (the layout sweep) gets the screens straight away. */
  // Every clock a session can have running; mount and unmount both stop them all.
  function stopTimers() {
    stopClock(); stopCountIn(); stopRoundIntro();
    if (countdown) { countdown.stop(); countdown = null; }
  }
  function mount(el, exit, opts) {
    /* Mounted over a session that was never unmounted (the address changed by
       hand or by the browser's Back, then Resume): its rest was still counting
       and moved the NEW mount on a step — a round skipped, unlogged. */
    stopTimers();
    container = el; onExit = exit; Sound.want(true); Sound.unlock(); WakeLock.on();
    // Back from "Go home, resume later": the time away was a pause.
    if (state.pausedAt) { state.pausedMs = (state.pausedMs || 0) + Date.now() - state.pausedAt; delete state.pausedAt; save(); }
    // Set BEFORE the first render, so a part that starts its own clock (a
    // cardio warm-up) waits for Go! instead of running under the 3 · 2 · 1.
    if (opts && opts.countIn) state.counting = true;
    render();
    startClock();
    if (opts && opts.countIn) sessionCountIn();
  }
  function unmount() {
    Sound.want(false);                     // hand the phone's audio back (timer.js)
    stopTimers();
    var hs = document.querySelector(".hold-screen"); if (hs) hs.remove();   // leaving mid-hold
    setResting(false); WakeLock.off();
    // The screen that mounted it is gone: its exit must not run for a later
    // Discard from Home (it used to send a week screen back to this week).
    onExit = null;
  }
  // Discard: the session and anything logged in it are removed, not left
  // behind as an "unfinished" workout in History.
  function abandon() {
    var s = state || pending();
    if (s && s.workoutSaved !== false) Store.deleteWorkout(s.workoutId);
    var exit = onExit;                     // unmount forgets it
    unmount(); clear(); exit && exit();
  }
  // Sign-out: drop the saved session from this phone WITHOUT touching the
  // server — whatever it logged may already be uploaded and stays in History.
  function forget() { if (state) unmount(); clear(); }
  /* Where a session is, in the words its own screens use: "Warm-up",
     "Block C · round 2 of 3", "Block F · Tabata", "WOD". For the In progress
     card and the "… is in progress" question (they said "step 9 of 32"). */
  function place(st) {
    var s = st && st.steps[st.i]; if (!s) return "";
    if (s.kind === "warmup") return "Warm-up";
    if (s.kind === "done") return "All parts done";
    var name = st.kind === "cardio" ? s.blockName || "Block " + s.block : "Block " + s.block;
    return name + (s.kind === "tabata" ? " · Tabata" : s.kind === "rest" ? " · rest" : s.kind === "round" && s.rounds > 1 ? " · round " + s.round + " of " + s.rounds : "");
  }

  /* Rest is a different mode, so it looks like one: the whole screen turns
     blue, including the phone's status bar. Toggled by the rest timer and by
     Tabata's rest phases; always switched off when leaving them. */
  function setResting(on) {
    document.body.classList.toggle("is-resting", !!on);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", on ? getComputedStyle(document.documentElement).getPropertyValue("--rest").trim() : Theme.uiColor());
  }

  /* ONE clock for every timed step (28 Dec 2026) — a rest, a Tabata, a cardio
     day's timed part. Each is a list of phases, { kind: "work" | "rest", sec },
     run one after another. The step paints its own screen (o.onPhase, o.onTick)
     and says what a phase starts with (o.startCue); the cues INSIDE a phase are
     the Countdown's one rule (timer.js). Before this the three were separate
     copies that had drifted apart: different cues, and none of them survived
     leaving the app.

     Where the clock is, is written down every second (TIMER_KEY — its own
     small key, not the whole session), so a timed step picks up where it was:
     paused ("Go home, resume later", or the pause screen open when the app
     was closed) → exactly the time that was left; not paused (the app was
     closed or reloaded mid-timer) → the clock kept running meanwhile, as the
     session's own time does. */
  var TIMER_KEY = "freeco.timer";
  function dropTimer() { try { localStorage.removeItem(TIMER_KEY); } catch (e) {} }
  function keepTimer(t) {
    t.id = state.workoutId; t.i = state.i; t.at = Date.now(); t.paused = !!state.pausedAt;
    try { localStorage.setItem(TIMER_KEY, JSON.stringify(t)); } catch (e) {}
  }
  function savedTimer() {
    try {
      var t = JSON.parse(localStorage.getItem(TIMER_KEY) || "null");
      return t && state && t.id === state.workoutId && t.i === state.i ? t : null;
    } catch (e) { return null; }
  }
  /* Where to pick a timed step up: null = from the start; { done: true } =
     its time ran out while away (or it ended and its record screen was
     showing); else { ix, left, total } — the phase, its seconds left and its
     full length. */
  function restorePoint(phases) {
    var t = savedTimer();
    if (!t) return null;
    if (t.done) return { done: true };
    if (!phases[t.ix]) return null;
    if (t.paused) return { ix: t.ix, left: t.left, total: t.total };
    var ix = t.ix, total = t.total, left = t.left - (Date.now() - t.at) / 1000;
    while (left <= 0) {
      ix++;
      if (ix >= phases.length) return { done: true };
      total = phases[ix].sec; left += total;
    }
    return { ix: ix, left: Math.max(1, Math.ceil(left)), total: total };
  }
  /* The pause screen opening or closing: the note says which, and restarts
     its own clock, so a restore reads it right. */
  function noteTimerPause() {
    var t = savedTimer();
    if (t && !t.done) { if (countdown && countdown.left) t.left = countdown.left(); keepTimer(t); }
  }
  var phasesLeft = null;       // seconds left in the timed step now running, or null (leftText)
  function runPhases(phases, o, from) {
    var ix = 0;
    phasesLeft = function () {
      var n = countdown && countdown.left ? countdown.left() : 0;
      for (var k = ix + 1; k < phases.length; k++) n += phases[k].sec;
      return n;
    };
    function start(n, left, total, quiet) {
      ix = n;
      var p = phases[ix];
      o.onPhase && o.onPhase(p, ix, phases[ix + 1]);
      if (!quiet && o.startCue) o.startCue(p, ix);
      countdown = new Countdown(left || p.sec, { kind: p.kind, total: total || p.sec, endSound: null,
        onTick: function (l, full) { keepTimer({ ix: ix, left: l, total: full }); o.onTick && o.onTick(l, full, p); },
        onDone: next });
    }
    function next() {
      countdown = null;
      if (ix + 1 < phases.length) start(ix + 1);
      else { phasesLeft = null; dropTimer(); o.onDone && o.onDone(); }
    }
    if (from) start(from.ix, from.left, from.total, true); else start(0);
    return {
      skip: function () { if (countdown) countdown.stop(); next(); },           // on to the next phase now
      extend: function (sec) { if (countdown) countdown.extend(sec); },
      stop: function () { if (countdown) { countdown.stop(); countdown = null; } phasesLeft = null; dropTimer(); },
    };
  }

  /* The session's running time, top right of every screen's header (Javier,
     13 Sep 2026). One ticker for the whole session paints whichever header is
     on screen; it counts from state.startedAt, so a re-render or a resumed
     session shows the same time. */
  var clockTimer = null;
  function clockText() {
    if (state.counting) return "0:00";
    var s = Math.floor(activeMs() / 1000);
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = String(s % 60).padStart(2, "0");
    return h ? h + ":" + String(m).padStart(2, "0") + ":" + sec : m + ":" + sec;
  }
  function paintClock() {
    if (!state || !container) return;
    var now = clockText();
    container.querySelectorAll("[data-clock]").forEach(function (el) { if (el.textContent !== now) el.textContent = now; });
    // The time left counts down with the clock, also through a long timed part.
    var lf = container.querySelector("[data-left]");
    if (lf) { var txt = leftText(); if (lf.textContent !== txt) lf.textContent = txt; }
    // A dot on Pause while sound should be playing and has stopped (Sound.stuck);
    // the pause screen's Test repairs it.
    var pb = container.querySelector(".btn--pause");
    if (pb) {
      var stuck = Sound.stuck();
      if (pb.classList.contains("has-alert") !== stuck) {
        pb.classList.toggle("has-alert", stuck);
        if (stuck) pb.setAttribute("aria-label", "Pause. Sound has stopped: open to fix it");
        else pb.removeAttribute("aria-label");
      }
    }
  }
  // Time in the session, pauses left out (pausedMs so far, plus a pause going on now).
  function activeMs() {
    var paused = (state.pausedMs || 0) + (state.pausedAt ? Date.now() - state.pausedAt : 0);
    return Math.max(0, Date.now() - new Date(state.startedAt) - paused);
  }
  function startClock() { stopClock(); paintClock(); clockTimer = setInterval(paintClock, 1000); }
  function stopClock() { if (clockTimer) { clearInterval(clockTimer); clockTimer = null; } }

  function startedText() {
    return "Started " + window.App.dayDate(state.startedAt) + " at " + window.App.hhmm(state.startedAt);
  }
  // On the session's first screen only — the done screen repeats it.
  function startedLine() {
    return state.i === 0 ? '<p class="started" data-started>' + esc(startedText()) + "</p>" : "";
  }

  /* 3 · 2 · 1 · Go! over the first screen when a session starts (Javier,
     13 Sep 2026), so it is clear the workout has begun. Orange — this is work —
     with soft blips (silent when sound is muted in the menu) and the app's
     biceps on Go!. The session's time starts at Go!, not at the tap on Start.
     Escape skips straight to Go!. */
  var countInTimer = null;
  /* 3 · 2 · 1 · Go! over everything, orange. Used for the session's start
     (sessionCountIn) and for a Tabata's Start (Javier, 16 Sep 2026: "give like
     3 seconds to prepare"). o.title on top; o.onGo runs at "Go!"; o.onEnd once
     the layer has gone, so what follows is never hidden under it. A tap or
     Escape skips straight to Go!. unmount (stopCountIn) cancels it, and then
     neither runs. */
  function countIn(o) {
    var ov = document.createElement("div");
    ov.className = "countin";
    ov.innerHTML = '<div class="countin__title">' + esc(o.title) + "</div>" +
      '<div class="countin__logo" aria-hidden="true">' + ICONS.bicep + "</div>" +
      '<div class="countin__n" aria-live="assertive"></div>';
    var n = ov.querySelector(".countin__n"), left = 3, begun = false;
    var meta = document.querySelector('meta[name="theme-color"]');
    document.body.classList.add("is-counting");
    if (meta) meta.setAttribute("content", getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
    var release = UI.overlay(ov, o.label || o.title, begin);
    function show(t) { n.textContent = t; n.classList.remove("pop"); void n.offsetWidth; n.classList.add("pop"); }
    function tick() {
      if (left > 0) { show(String(left)); Sound.introCount(); left--; countInTimer = setTimeout(tick, 1000); }
      else begin();
    }
    function begin() {
      if (begun) return;
      begun = true; clearTimeout(countInTimer);
      if (o.onGo) o.onGo();
      show("Go!"); ov.classList.add("is-go"); Sound.introGo();
      countInTimer = setTimeout(end, 700);
    }
    function end() {
      countInTimer = null; release(); ov.remove();
      document.body.classList.remove("is-counting");
      if (meta) meta.setAttribute("content", Theme.uiColor());
      if (o.onEnd) o.onEnd();
    }
    tick();
  }
  // The session's own time starts at Go!, not at the tap on Start.
  function sessionCountIn() {
    state.counting = true; paintClock();
    countIn({ title: state.title, label: "Starting " + state.title, onGo: function () {
      state.startedAt = new Date().toISOString(); state.counting = false; save();
      paintClock();
      container.querySelectorAll("[data-started]").forEach(function (el) { el.textContent = startedText(); });
    }, onEnd: function () { if (afterCountIn) { var f = afterCountIn; afterCountIn = null; f(); } } });
  }
  var afterCountIn = null;     // a clock waiting for the session's Go! (renderIntervals)
  function stopCountIn() {
    afterCountIn = null;
    if (countInTimer) { clearTimeout(countInTimer); countInTimer = null; }
    var ov = document.querySelector(".countin"); if (ov) ov.remove();
    document.body.classList.remove("is-counting");
    if (state && state.counting) state.counting = false;
  }

  var stepMove = null;       // the move render() plays: Done → "forward", Back → "back"
  function go(delta) {
    stepMove = delta < 0 ? "stepBack" : "stepForward";
    if (countdown) { countdown.stop(); countdown = null; }
    phasesLeft = null;
    dropTimer();                                    // leaving the step on purpose: its clock is over
    var n = state.i + delta;
    while (delta < 0 && n > 0 && state.steps[n].kind === "rest") n--;   // never sit through a rest twice
    state.i = Math.max(0, Math.min(state.steps.length - 1, n));
    save(); render();
  }

  /* How much of the session is done, 0–1: the parts and rounds behind you out
     of all of them (rests don't count). 1 on the end screen. */
  function doneShare() {
    var all = 0, done = 0;
    state.steps.forEach(function (s, n) {
      if (s.kind === "rest" || s.kind === "done") return;
      all++; if (n < state.i) done++;
    });
    return all ? Math.round(done / all * 100) / 100 : 1;
  }
  /* Ended before the last part (the pause screen's "End and save now"), a
     workout is saved as stopped early: no finished_at, its share in done_share
     (db/014). It used to be saved as done, with full points, after one round. */
  function finish() {
    var share = doneShare(), early = share < 1;
    var finished = early ? null : new Date().toISOString();
    var dur = Math.round(activeMs() / 1000);                 // paused time is not workout time
    var session = window.App.sessionByKey(state.key);
    var sets = Object.keys(state.logs).length;
    var hasScore = state.scores && Object.keys(state.scores).length;
    Store.saveWorkout({ id: state.workoutId, user_id: state.userId, session_key: state.key,
      block: session.block, kind: state.kind || "plan", week_start: state.weekStart, started_at: state.startedAt,
      finished_at: finished, duration_seconds: dur, score: hasScore ? state.scores : null,
      done_share: early ? share : null });
    var id = state.workoutId, key = state.key;                 // clear() forgets them
    var exit = onExit;
    if (!early) Sound.done();
    unmount(); clear();
    exit && exit({ finished: true, early: early, duration: dur, sets: sets, workoutId: id, key: key });
  }

  /* A timed block is over: the jingle — unless it was the session's last
     block, where Save and finish plays it seconds later (it used to play
     twice in a row at the end of every session with a Tabata). */
  function blockJingle() {
    var next = state.steps[state.i + 1];
    if (next && next.kind !== "done") Sound.done();
  }

  // ---------------------------------------------------------------- chrome
  /* Where you are in the workout (Javier, 28 Dec 2026: "difficult to track
     where am I … how much left"): one segment per part, as WIDE as the part
     is long, and under it the same in words — which part of how many, and
     about how long is left. The times are estimates (stepSeconds): a timed
     part is exact, a round is a guess at how long its movements take. */
  var WARMUP_SECONDS = 300, MOVE_SECONDS = 45;
  function stepSeconds(st) {
    if (st.kind === "rest") return st.seconds;
    if (st.kind === "intervals") return st.seconds || st.phases.reduce(function (n, p) { return n + p.sec; }, 0);
    if (st.kind === "tabata") { var c = st.tabata.cycles || 8; return c * st.tabata.work_seconds + (c - 1) * st.tabata.rest_seconds; }
    if (st.kind === "warmup") return WARMUP_SECONDS;
    if (st.kind === "round") {
      return st.items.reduce(function (n, it) {
        var e = it.exercise, sides = e.per_side ? 2 : 1;
        return n + (e.seconds ? e.seconds * (e.holds || 1) : MOVE_SECONDS) * sides;
      }, 0);
    }
    return 0;
  }
  /* "25 min left" (an estimate): the steps after this one, plus what is left of this
     one. A timed step (a rest, a Tabata, a cardio part) reports what its own
     clock has left (runPhases), so the line stays true through a 30-minute
     part and after one is picked up again; anything else counts whole until
     it is done. */
  function leftText() {
    var left = 0;
    state.steps.forEach(function (st, n) { if (n > state.i) left += stepSeconds(st); });
    var cur = state.steps[state.i];
    var mins = Math.round((left + (phasesLeft && countdown ? phasesLeft() : stepSeconds(cur))) / 60);
    // No "about": it sits under the clock, where the round squares need the width.
    return cur.kind === "done" ? "" : mins >= 1 ? mins + " min left" : "almost done";
  }
  /* Progress through the whole session (Javier, 30 Dec 2026: "a better visual
     cue to see the progress of the whole session"): one segment per part, as
     wide as the part is long, with the part's letter under it (W warm-up, A–G
     blocks, T Tabata…). Done parts are solid; the part you are in FILLS as its
     rounds go by. "Part 3 of 8" is still said, for a screen reader. */
  function progressBar(step) {
    var perSeg = state.segments.map(function () { return 0; }), before = 0;
    state.steps.forEach(function (st, n) {
      if (st.seg >= perSeg.length) return;
      perSeg[st.seg] += stepSeconds(st);
      if (st.seg === step.seg && n < state.i) before += stepSeconds(st);
    });
    var last = step.seg >= state.segments.length;
    var fill = last || !perSeg[step.seg] ? 0 : Math.round(100 * before / perSeg[step.seg]);
    function grow(ix) { return ' style="flex-grow:' + Math.max(1, Math.round(perSeg[ix])) + '"'; }
    return '<div class="progress-wrap">' +
      '<div class="progress" aria-hidden="true">' + state.segments.map(function (s, ix) {
        return '<i class="' + (ix < step.seg ? "done" : ix === step.seg ? "now" : "") + '"' + grow(ix) + ">" +
          (ix === step.seg ? '<b style="width:' + fill + '%"></b>' : "") + "</i>"; }).join("") + "</div>" +
      '<div class="progress__letters" aria-hidden="true">' + state.segments.map(function (s, ix) {
        return "<span" + (ix === step.seg ? ' class="now"' : "") + grow(ix) + ">" + esc(s) + "</span>"; }).join("") + "</div>" +
      '<span class="sr-only">' + (last ? "All " + state.segments.length + " parts done" : "Part " + (step.seg + 1) + " of " + state.segments.length) + "</span>" +
    "</div>";
  }
  /* Which round, to SEE and not only read (Javier, 30 Dec 2026): one square
     per round — a tick on a solid square for a round done, this one filled
     with its number (red on a block's last round), the ones to come as
     outlines. Past PIPS_MAX rounds the squares don't fit beside Pause and the
     clock at 320, so the line goes back to words. */
  var PIPS_MAX = 4;
  function roundLine(step, tone, strong) {
    var cls = tone === "last" ? "head-round is-last" : "head-round";
    if (step.kind !== "round" || step.rounds < 2 || step.rounds > PIPS_MAX) return '<b class="' + cls + '">' + esc(strong) + "</b>";
    var pips = "";
    for (var r = 1; r <= step.rounds; r++) {
      pips += '<i class="' + (r < step.round ? "done" : r === step.round ? "now" : "") + '">' + (r < step.round ? ICONS.check : r) + "</i>";
    }
    return '<b class="' + cls + '" role="img" aria-label="' + esc(strong) + '">Round<span class="pips">' + pips + "</span></b>";
  }
  /* The same header on every session screen: Pause left, where you are in the
     middle, the clock and the time left on the right. `strong` is the part of
     the middle line you must not miss: on a round screen, which round this is
     (Javier, 29 Dec 2026: "round 1 of… not visible enough"). The sides take
     the width they need and the middle gets the rest: with fixed sides the
     round squares pushed the clock past the screen's margin. */
  function header(step, sub, tone, strong) {
    return '<div class="head">' +
      '<button class="btn btn--ghost btn--pause" data-act="pause">' + ICONS.pause + '<span class="pause-label">Pause</span></button>' +
      '<div class="head-mid">' +
      // The title opens the whole workout (showOverview), on every screen.
      '<button class="eyebrow head-title" type="button" data-act="overview" aria-haspopup="dialog">' + esc(state.title) + "</button>" +
      '<div class="head-sub">' + esc(sub || "") + (strong ? " " + roundLine(step, tone, strong) : "") + "</div></div>" +
      '<div class="head-right"><span class="head-clock" data-clock role="timer" aria-label="Time in this session">' + clockText() + "</span>" +
        '<span class="head-left" data-left>' + leftText() + "</span></div></div>" +
      progressBar(step);
  }
  function footer(label) {
    return '<div class="actions">' +
      '<button class="btn btn--ghost" data-act="back"' + (state.i === 0 ? " disabled" : "") + ">Back</button>" +
      // The ✓ is its own span so it can confirm the tap (bind, data-act=next).
      '<button class="btn btn--primary btn--big" data-act="next">' +
        esc(label.replace(/\s*✓$/, "")) + '<span class="tick">✓</span></button></div>';
  }

  function render() {
    var step = state.steps[state.i];
    stopRoundIntro();
    // A new round announces itself (see roundIntro) — only when you arrive at
    // it by Done, never on Back, a resume or the session's very first screen.
    var intro = step.kind === "round" && stepMove === "stepForward" && state.i > 0 && !state.counting;
    setResting(step.kind === "rest");
    UI.announce(step.kind === "round" ? "Block " + step.block + ", round " + step.round + " of " + step.rounds
      : step.kind === "rest" ? "Rest" : step.kind === "warmup" ? "Warm-up" : step.kind === "tabata" ? "Tabata"
      : step.kind === "intervals" ? step.blockName : "Session complete");
    if (step.kind === "warmup") renderWarmup(step);
    else if (step.kind === "round") renderRound(step);
    else if (step.kind === "rest") renderRest(step);
    else if (step.kind === "tabata") renderTabata(step);
    else if (step.kind === "intervals") renderIntervals(step);
    else renderDone();
    /* Motion: only the body moves (the header and progress bar are drawn
       again identical, so they stay still), and it starts at the top — the
       Done button of a long round sits low on the page. */
    if (stepMove) { window.scrollTo(0, 0); UI.enter(container.lastElementChild, stepMove); stepMove = null; }
    if (intro) roundIntro(step);
  }

  /* "Round 2 · Go!" (Javier, 24 Oct 2026): after Done two rounds of a block
     look almost the same, so it was hard to see that a new one had begun. A
     short layer over the new round says which it is, then "Go!", and is gone
     in about a second and a half; a tap skips it. Silent — sounds are for
     clocks only. The LAST round of a block is red, the same red the round's
     own screen then keeps (.screen--last), so it is never missed. A one-round
     block has no "last", only "Round 1". The layer is for the eyes only
     (aria-hidden): UI.announce in render() already says the round aloud. */
  var introTimers = [], introEl = null;
  function stopRoundIntro() {
    introTimers.forEach(clearTimeout); introTimers = [];
    if (introEl) { introEl.remove(); introEl = null; }
    document.body.classList.remove("is-lastintro");
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta && !document.body.classList.contains("is-resting") && !document.body.classList.contains("is-counting")) meta.setAttribute("content", Theme.uiColor());
  }
  function isLastRound(step) { return step.rounds > 1 && step.round === step.rounds; }
  function roundIntro(step) {
    var last = isLastRound(step);
    var ov = document.createElement("div");
    ov.className = last ? "roundintro roundintro--last" : "roundintro";
    ov.setAttribute("aria-hidden", "true");
    ov.innerHTML = '<div class="roundintro__block">' + window.App.cueHTML(step.blockName) + "</div>" +
      '<div class="roundintro__n pop">' + (last ? "Last round" : "Round " + step.round) + "</div>" +
      '<div class="roundintro__of">' + (step.rounds > 1 ? (last ? "Round " + step.round + " of " + step.rounds : "of " + step.rounds) : "") + "</div>";
    document.body.appendChild(ov); introEl = ov;
    if (last) {
      document.body.classList.add("is-lastintro");           // the status bar and page edges turn red with it
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", getComputedStyle(document.documentElement).getPropertyValue("--danger").trim());
    }
    function go() {
      var n = ov.querySelector(".roundintro__n");
      n.textContent = "Go!"; n.classList.remove("pop"); void n.offsetWidth; n.classList.add("pop");
      ov.querySelector(".roundintro__of").textContent = "";
    }
    function end() { stopRoundIntro(); }
    ov.addEventListener("click", end);
    introTimers.push(setTimeout(go, 850), setTimeout(end, 1500));
  }

  // ---------------------------------------------------------------- warm-up
  /* The coach's warm-up text is a heading, an instruction ("1 round, 8/10 reps
     each exercise:") and then every movement listed again. The grid already
     names each movement, so only the lines up to the instruction are shown —
     the full list pushed the Done button off a phone screen. */
  function warmupInstruction(text) {
    var lines = String(text || "").split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
    var cut = lines.findIndex(function (l) { return /rep|round/i.test(l); });
    return (cut === -1 ? lines.slice(0, 1) : lines.slice(0, cut + 1)).join("\n").replace(/:\s*$/, "");
  }

  function renderWarmup(step) {
    container.innerHTML = header(step, "Warm-up · " + step.exercises.length + " movements") + warmupBody(step);
    bind(step);
  }
  /* Each screen's content as markup with no side effects. */
  function warmupBody(step) {
    var instr = warmupInstruction(step.text);
    return '<section class="screen" id="scr">' +
        window.App.coachNote(instr) +
        '<div class="thumb-grid">' + step.exercises.map(function (e) {
          return moveThumb({ id: e.id, name: e.name });
        }).join("") + "</div>" +
        footer("Warm-up done ✓") +
        // Under the button, never above it: at 320px it pushed Done off the screen.
        startedLine() +
      "</section>";
  }

  // ---------------------------------------------------------------- one round
  function renderRound(step) {
    // The block's letter is on every card below (A1, A2): the line is the round alone.
    container.innerHTML = header(step, "", isLastRound(step) ? "last" : "",
      (isLastRound(step) ? "Last round " : "Round ") + step.round + " of " + step.rounds) + roundBody(step);
    bind(step);
  }
  function roundBody(step) {
    return '<section class="' + (isLastRound(step) ? "screen screen--last" : "screen") + '" id="scr">' +
        // Three or more movements (the core circuits) get a denser card so the
        // whole round — and the Done button — still fits one phone screen.
        '<div class="ex-list' + (step.items.length >= 3 ? " ex-list--dense" : "") + '">' +
          step.items.map(exerciseCard).join("") + "</div>" +
        footer(step.round < step.rounds ? "Round " + step.round + " done ✓" : "Block done ✓") +
        startedLine() +                        // a session with no warm-up starts here
      "</section>";
  }

  /* The weight logged for the same movement earlier in THIS session — the
     nearest round before this one. Today beats last time (Javier, 13 Sep
     2026): round 2 starts from what round 1 was today, not last week's round 2. */
  function earlierToday(it) {
    for (var i = state.i - 1; i >= 0; i--) {
      var s = state.steps[i];
      if (s.kind !== "round") continue;
      var match = s.items.find(function (x) { return x.exercise.id === it.exercise.id; });
      var log = match && state.logs[match.setId];
      if (log && log.weight != null) return log.weight;
    }
    return null;
  }

  function exerciseCard(it, ix) {
    var e = it.exercise, id = e.id, img = preview(id);
    // Logged, or typed and not yet confirmed with Done (kept across leaving and coming back).
    var prev = state.logs[it.setId] || (state.draft && state.draft[it.setId]) || null;
    // Prefill, in order: this round as logged; the round before, today; the
    // same round last time (pyramids climb each round); whatever was lifted
    // last for this exercise.
    var today = prev ? null : earlierToday(it);
    var lastAll = state.last[id] || null;
    var last = lastAll && lastAll.byRound && lastAll.byRound[it.round] && lastAll.byRound[it.round].weight != null
      ? lastAll.byRound[it.round] : lastAll;
    var timed = !!it.target.timed;
    var w = prev ? prev.weight : (today != null ? today : (last && last.weight != null ? last.weight : ""));
    var r = prev ? prev.reps : (typeof it.target.n === "number" ? it.target.n : "");
    if (r == null) r = "";
    /* Logging is folded away (Javier, 12 Sep 2026): most sets are done with
       whatever weight is to hand and only a few movements are worth tracking,
       so a pair of boxes on every card was clutter. The weight sits behind one
       tap; the reps sit behind a second, because they are almost never changed.
       MAX sets (chin-ups) have no target, so their reps box opens with the
       weight rather than hiding another level down. */
    var needsBox = it.target.n === "MAX" || r === "";
    /* No weight for bodyweight, bands, TRX… (data/no_weight.json, Javier's
       review, 13 Sep 2026) — unless this round already has one logged, which
       always shows so nothing typed disappears. */
    var showWeight = !e.no_weight || !!(prev && prev.weight != null);
    var unitWord = timed ? "Seconds" : "Reps";
    var target = typeof it.target.n === "number" ? it.target.n : null;
    var repsEdited = target != null && r !== "" && +r !== target;
    /* Two icons in the card's bottom corners (Javier, 12 Sep 2026): a dumbbell
       bottom-left opens the weight, an arrows-repeat bottom-right opens the
       reps. Just the icon when there is nothing to say; the number beside it
       when there is. The weight box is PREFILLED with last time's weight, so
       the value alone can't tell the two apart — `prev` is what says this round
       was logged here. A carried-over weight shows in the accent. */
    var logged = prev && prev.weight != null;
    var wLabel = logged ? chip(prev.weight, "logged")
      : today != null ? chip(today, "round")
      : (w !== "" && w != null ? chip(w, "last") : "");
    var carried = logged ? null : (today != null ? "previous round" : "last time");
    /* Picture first (Javier, 30 Dec 2026): the preview fills the top of the
       card; under it one bar — the reps as big as the bar allows, then what the
       movement is and the weight, then the two tools. A timed hold's Start
       sits ON the picture, so the bar keeps its room. */
    return '<article class="ex-card">' +
      '<div class="ex-card__pic">' +
        '<button class="ex-card__thumb" data-zoom="' + esc(id) + '" aria-label="Show ' + esc(window.App.cueText(e.name)) + ' larger">' +
          (img ? '<img src="' + img + '" alt="">' : "") + "</button>" +
        (timed ? '<button class="btn btn--hold" data-hold="' + ix + '" data-side="1">' + ICONS.play +
          esc(it.target.n) + " sec" + (e.per_side ? " · side 1" : "") + "</button>" : "") +
      "</div>" +
      '<div class="ex-card__body">' +
        '<div class="ex-card__target' + (repsEdited ? " is-edited" : "") + '" data-target-for="' + ix + '"' +
          (target != null ? ' data-target="' + esc(target) + '"' : "") + ">" +
          '<span data-target-n="' + ix + '">' + esc(repsEdited ? r : it.target.n) + "</span> <small>" + esc(it.target.unit) + "</small>" +
          (target != null
            ? ' <button class="target__reset" type="button" data-repsreset="' + ix + '"' +
              ' aria-label="Back to ' + esc(target) + ' ' + esc(it.target.unit) + '"' + (repsEdited ? "" : " hidden") + ">\u21ba</button>"
            : "") +
        "</div>" +
        '<div class="ex-card__what">' +
          '<div class="ex-card__label">' + esc(it.label) + "</div>" +
          '<div class="ex-card__name">' + window.App.cueHTML(e.name) + "</div>" +
          (showWeight ? '<div class="ex-card__kg" data-kg="' + ix + '">' + wLabel + "</div>" : "") +
          (it.note ? '<div class="ex-card__cue">' + esc(it.note) + "</div>" : "") +
        "</div>" +
        '<div class="logbtns">' +
          (showWeight
            ? '<button class="logbtn" type="button" data-logtoggle="' + ix + '" aria-expanded="false" aria-controls="log' + ix + '"' +
                ' aria-label="' + esc(weightLabel(logged ? prev.weight : w, carried)) + '">' + ICONS.dumbbell + "</button>"
            // No weight, but reps with no target (MAX) still need their box.
            : needsBox
              ? '<button class="logbtn" type="button" data-logtoggle="' + ix + '" aria-expanded="false" aria-controls="log' + ix + '"' +
                  ' aria-label="' + esc(repsLabel(unitWord, "")) + '">' + ICONS.arrowsRepeat + "</button>"
              : "") +
          (needsBox ? "" :
            '<button class="logbtn" type="button" data-repstoggle="' + ix + '" aria-expanded="false"' +
              ' aria-label="' + esc(repsLabel(unitWord, repsEdited ? r : "")) + '">' + ICONS.arrowsRepeat + "</button>") +
        "</div>" +
      "</div>" +
      (showWeight || needsBox ? '<div class="logpanel" id="log' + ix + '" data-logpanel="' + ix + '" hidden>' : "") +
        // \u2212 and + step 1 kg (Javier, 13 Sep 2026); a half kilo is still typed.
        (showWeight ? '<div class="logfield logfield--step"><label for="w' + ix + '">kg</label>' +
          '<button class="iconbtn iconbtn--line" type="button" data-wstep="-1" data-for="' + ix + '" aria-label="1 kilo less">' + ICONS.minus + "</button>" +
          '<input class="input input--sm input--num" id="w' + ix + '" data-w="' + ix + '" inputmode="decimal" placeholder="\u2014" value="' + esc(w) + '">' +
          '<button class="iconbtn iconbtn--line" type="button" data-wstep="1" data-for="' + ix + '" aria-label="1 kilo more">' + ICONS.plus + "</button>" +
          '<button class="iconbtn iconbtn--accent logok" type="button" data-logdone="' + ix + '" aria-label="Done">' + ICONS.check + "</button></div>" : "") +
        (needsBox
          ? '<div class="logfield"><label for="r' + ix + '">' + (timed ? "sec" : "reps") + "</label>" +
            '<input class="input input--sm input--num" id="r' + ix + '" data-r="' + ix + '" inputmode="numeric" placeholder="' + (it.target.n === "MAX" ? "how many?" : "\u2014") + '" value="' + esc(r) + '">' +
            '<button class="iconbtn iconbtn--accent logok" type="button" data-logdone="' + ix + '" aria-label="Done">' + ICONS.check + "</button></div>"
          : "") +
      (showWeight || needsBox ? "</div>" : "") +
      (needsBox ? "" :
        '<div class="logpanel logpanel--reps" data-repsbox="' + ix + '" hidden>' +
          '<div class="logfield"><label for="r' + ix + '">' + (timed ? "sec" : "reps") + "</label>" +
            '<input class="input input--sm input--num" id="r' + ix + '" data-r="' + ix + '" inputmode="numeric" value="' + esc(r) + '" aria-label="' + unitWord + '">' +
            '<button class="iconbtn iconbtn--accent logok" type="button" data-repsdone="' + ix + '" aria-label="Done">' + ICONS.check + "</button></div>" +
          '<button class="textlink textlink--inline logpanel__reset" type="button" data-repsreset="' + ix + '">Back to ' + esc(target) + "</button>" +
        "</div>") +
      "</article>";
  }

  /* The weight line under a movement's name, and its buttons' accessible names. A carried-over
     value SAYS "last time" beside the number, not just in the accent: colour
     alone is invisible to a screen reader and to a colour-blind eye, and the
     whole point of the distinction is knowing whether this set is recorded.
     An aria-label overrides the button's content, so the name has to carry
     the number itself — and it is built here, once, for render and sync. */
  /* kind: "logged" (plain); "last" and "round" (accent + the words — carried
     from last time, or from the round before today); "edited" (accent; the
     non-colour cue is the ↺ beside the target, which this chip mirrors). */
  /* unit: "kg" on a weight, so the card says what the number is, as every other
     weight in the app does (Javier, 13 Sep 2026). Wrapped with the number so it
     stays on the number's line above "Last time". */
  function chip(v, kind) {
    // "previous round", not "last round": on a block's final round "Last round" is the red heading.
    var words = { last: "last time", round: "previous round" }[kind];
    return '<b class="kg' + (kind === "logged" ? "" : " kg--last") + '"><span class="kg__num">' + esc(v) + '<span class="kg__unit">kg</span></span>' +
      (words ? '<small class="kg__last">' + words + "</small>" : "") + "</b>";
  }
  function weightLabel(v, carried) {
    return "Weight in kilos" + (v === "" || v == null ? ", not set" : ": " + v + (carried ? ", " + carried : ""));
  }
  function repsLabel(unitWord, v) { return "Change " + unitWord.toLowerCase() + (v === "" || v == null ? "" : ": " + v); }

  /* Keep the folded views honest about what the hidden inputs hold. */
  function syncChip(ix) {
    var inp = container.querySelector('[data-w="' + ix + '"]');
    var btn = container.querySelector('[data-logtoggle="' + ix + '"]');
    var line = container.querySelector('[data-kg="' + ix + '"]');
    if (!inp || !btn) return;
    // What will be saved, not what was typed: "abc" shows nothing.
    var n = window.App.kg(inp.value), v = n == null ? "" : String(n);
    if (line) line.innerHTML = v !== "" ? chip(v, "logged") : "";
    btn.setAttribute("aria-label", weightLabel(v, false));
    keepDraft(ix);
  }
  /* What is typed on a round stays if you leave before Done: it is read the
     way logRound reads it and kept with the session, then dropped once logged. */
  function typed(ix) {
    var wEl = container.querySelector('[data-w="' + ix + '"]'), rEl = container.querySelector('[data-r="' + ix + '"]');
    return { weight: wEl ? window.App.kg(wEl.value) : null, reps: rEl ? window.App.count(rEl.value) : null };
  }
  function keepDraft(ix) {
    var step = state.steps[state.i], it = step && step.items && step.items[ix];
    if (!it) return;
    (state.draft || (state.draft = {}))[it.setId] = typed(ix);
    save();
  }
  function syncTarget(ix) {
    var inp = container.querySelector('[data-r="' + ix + '"]');
    var line = container.querySelector('[data-target-for="' + ix + '"]');
    if (!inp || !line) return;
    var nSpan = line.querySelector('[data-target-n="' + ix + '"]');
    var reset = line.querySelector(".target__reset");
    var target = line.getAttribute("data-target");      // one source of truth
    // Emptied or not a number: the programme's own figure shows, since that is what is saved.
    var n = window.App.count(inp.value), v = n == null ? "" : String(n);
    var shown = v !== "" ? v : target;
    if (nSpan && shown != null) nSpan.textContent = shown;
    var edited = target != null && v !== "" && +v !== +target;
    line.classList.toggle("is-edited", edited);
    if (reset) reset.hidden = !edited;
    // the reps button says the changed number too
    var rBtn = container.querySelector('[data-repstoggle="' + ix + '"]');
    if (rBtn) rBtn.setAttribute("aria-label", repsLabel(inp.getAttribute("aria-label") || "Reps", edited ? v : ""));
    keepDraft(ix);
  }

  function logRound(step) {
    ensureWorkout();
    step.items.forEach(function (it, ix) {
      var t = typed(ix), weight = t.weight, reps = t.reps;
      // A reps box left empty means the programme's own number.
      if (reps == null && typeof it.target.n === "number") reps = it.target.n;
      if (state.draft) delete state.draft[it.setId];
      var row = { id: it.setId, workout_id: state.workoutId, user_id: state.userId, block_letter: step.block,
        round: step.round, exercise_id: it.exercise.id, exercise_name: it.exercise.name,
        weight: weight, reps: it.target.timed ? null : reps, seconds: it.target.timed ? reps : null,
        skipped: false, done_at: new Date().toISOString() };
      state.logs[it.setId] = { weight: weight, reps: reps };
      Store.saveSet(row);
    });
  }

  // ---------------------------------------------------------------- pause
  /* Pause instead of an X (Javier, 15 Sep 2026: leaving a workout deserves a
     clear choice, not a small cross). Everything stops: the rest or Tabata
     countdown holds its time left, the session clock stops, and paused time
     is not counted in the workout's duration. The pause screen offers Resume;
     Go home, resume later (still paused until you come back, see mount);
     End and save now (finish with what is logged); Discard this workout
     (asks first). A timed hold or the 3·2·1 cover the header, so neither can
     be paused mid-way. */
  var pausedRest = false;
  /* Sound on · Test · Mute (Javier, 16 Sep 2026). Test = Sound.repair: new
     audio built inside the tap, then a beep. Turning sound back on does the
     same, so it is audible at once. */
  function soundRowHTML() {
    var off = Sound.muted(), stuck = !off && Sound.stuck();
    return '<span class="pause-sound__state' + (stuck ? " is-stuck" : "") + '" role="status">' +
        (off ? "Sound off" : stuck ? "Sound stopped · tap Test" : "Sound on") + "</span>" +
      (off ? "" : '<button class="btn btn--ghost btn--sm" type="button" data-p="sound-test">' + ICONS.volumeHigh + "Test</button>") +
      '<button class="btn btn--ghost btn--sm" type="button" data-p="sound-mute">' +
        (off ? ICONS.volumeHigh + "Turn on" : ICONS.volumeXmark + "Mute") + "</button>" +
      mixLine();
  }
  /* Whether this phone lets the app play over Spotify (Sound.mixInfo). Says
     plainly when it can't, so a paused song has an explanation on screen. */
  function mixLine() {
    var m = Sound.mixInfo();
    var text = m.supported && m.type === "ambient" ? "Your music keeps playing while the app makes its sounds."
      : "On this phone the app’s sounds may pause your music.";
    return '<span class="pause-sound__mix">' + esc(text) + "</span>";
  }
  function pause() {
    if (!state || state.pausedAt) return;
    state.pausedAt = Date.now(); save();
    if (countdown && countdown.pause) countdown.pause();
    noteTimerPause();
    stopClock(); paintClock();
    pausedRest = document.body.classList.contains("is-resting");
    setResting(false);                             // the pause screen is not a rest
    var ov = document.createElement("div");
    ov.className = "pause-screen";
    /* Left-aligned from the top, like the timers (Javier, 30 Dec 2026): the
       session's time as the big number, where you stopped (the session's own
       progress bar) and how long is left; the sound row; Resume as the one big
       button, the rest smaller, Discard a little apart. */
    var clock = clockText();
    ov.innerHTML = '<div class="stage">' +
        '<div class="stageline"><div class="stageline__label">Paused</div><div class="stageline__side">' + esc(leftText()) + "</div></div>" +
        '<div class="timerface' + faceClass(clock) + '">' +
          '<div class="timerface__num" aria-label="Time in this session">' + clock + "</div></div>" +
        progressBar(state.steps[state.i]) +
        '<div class="pause-screen__title">' + esc(state.title) + "</div>" +
      "</div>" +
      '<div class="pause-sound" id="psound">' + soundRowHTML() + "</div>" +
      '<div class="pause-screen__actions">' +
        '<button class="btn btn--primary btn--big btn--block" type="button" data-p="resume">' + ICONS.play + "Resume</button>" +
        '<button class="btn btn--ghost btn--sm btn--block" type="button" data-p="home">Go home, resume later</button>' +
        '<button class="btn btn--ghost btn--sm btn--block" type="button" data-p="end">End and save now</button>' +
        '<button class="btn btn--ghost btn--sm btn--danger-text btn--block pause-screen__apart" type="button" data-p="discard">Discard this workout</button>' +
      "</div>";
    // The screen changing under it (browser Back) takes the layer away and leaves the session paused.
    var release = UI.overlay(ov, "Paused", resumeNow, function () { closeLayer(); }), closing = false;
    UI.enter(ov, "rise");
    function closeLayer() { if (closing) return; closing = true; release(); UI.leave(ov, function () { ov.remove(); }); }
    function resumeNow() { Sound.refresh(); closeLayer(); unpause(); }
    ov.addEventListener("click", function (e) {
      var b = e.target.closest("[data-p]"); if (!b) return;
      var a = b.getAttribute("data-p");
      if (a === "sound-test" || a === "sound-mute") {
        if (a === "sound-test") Sound.repair();
        else if (!Sound.toggleMuted()) Sound.repair();         // just turned on: one beep says so
        var row = ov.querySelector("#psound");
        row.innerHTML = soundRowHTML();
        var again = row.querySelector('[data-p="' + a + '"]') || row.querySelector("[data-p]");
        if (again) again.focus({ preventScroll: true, focusVisible: false });
        return;
      }
      if (a === "resume") resumeNow();
      else if (a === "home") { var exit = onExit; closeLayer(); unmount(); exit && exit({ finished: false }); }
      else if (a === "end") { closeLayer(); finish(); }
      else if (a === "discard") {
        UI.confirm({ title: "Discard this workout?", body: "Nothing from this session is kept, including the rounds you’ve logged.",
                     confirm: "Discard", cancel: "Keep it", danger: true })
          .then(function (ok) { if (ok) { closeLayer(); abandon(); } });
      }
    });
  }
  function unpause() {
    if (!state || !state.pausedAt) return;
    state.pausedMs = (state.pausedMs || 0) + Date.now() - state.pausedAt;
    delete state.pausedAt; save();
    if (pausedRest) setResting(true);
    if (countdown && countdown.resume) countdown.resume();
    noteTimerPause();
    startClock();
  }

  // ---------------------------------------------------------------- wiring
  function advance(step) {
    if (step.kind === "round") logRound(step);
    if (step.kind === "intervals") logIntervals(step);
    go(1);
  }

  /* Wires every control inside `root` (the whole runner by default). A part
     that redraws only its own body — a Tabata or a cardio part starting —
     passes that body: binding the whole container again gave the header's
     buttons a second listener, so the title opened the workout twice and it
     took two taps to close (Javier, 24 Oct 2026: "I need to tap twice"). */
  function bind(step, root) {
    root = root || container;
    root.querySelectorAll("[data-act]").forEach(function (b) {
      b.addEventListener("click", function () {
        var a = b.getAttribute("data-act");
        if (a === "next") {
          /* The ✓ settles first, then the screen moves (Javier, 16 Sep 2026:
             "anticipation on each action"). 110ms is under the threshold
             where a tap feels delayed, and it stops a double tap skipping
             two steps. */
          if (b.getAttribute("data-busy")) return;
          b.setAttribute("data-busy", "1");
          Sound.refresh();                         // fresh audio for the cues after this step (timer.js)
          UI.bump(b.querySelector(".tick"));
          setTimeout(function () { advance(step); }, 110);
        }
        else if (a === "back") go(-1);
        else if (a === "redo") { dropTimer(); render(); }
        else if (a === "skip") go(1);
        else if (a === "extend") { if (countdown) { countdown.extend(30); UI.bump(document.getElementById("t")); } }
        else if (a === "finish") finish();
        else if (a === "overview") showOverview();
        else if (a === "pause") pause();
      });
    });
    root.querySelectorAll("[data-after]").forEach(function (b) {
      b.addEventListener("click", function () { showUpcoming(state.steps[+b.getAttribute("data-after")]); });
    });
    root.querySelectorAll("[data-zoom]").forEach(function (b) {
      b.addEventListener("click", function (ev) { ev.stopPropagation(); zoom(b.getAttribute("data-zoom")); });
    });
    /* Fold the weight open, and the reps one level below it. The inputs stay
       in the DOM either way, so logRound still reads them by data-w/data-r —
       hiding them must never change what gets saved. */
    root.querySelectorAll("[data-logtoggle]").forEach(function (b) {
      b.addEventListener("click", function () {
        var ix = b.getAttribute("data-logtoggle");
        var panel = container.querySelector('[data-logpanel="' + ix + '"]');
        var open = panel.hidden;
        panel.hidden = !open;
        b.setAttribute("aria-expanded", String(open));
        if (open) { var f = panel.querySelector("input"); if (f) { f.focus(); f.select(); } }
      });
    });
    root.querySelectorAll("[data-repstoggle]").forEach(function (b) {
      b.addEventListener("click", function () {
        var box = container.querySelector('[data-repsbox="' + b.getAttribute("data-repstoggle") + '"]');
        var open = box.hidden;
        box.hidden = !open;
        b.setAttribute("aria-expanded", String(open));
        if (open) { var f = box.querySelector("input"); if (f) { f.focus(); f.select(); } }
      });
    });
    /* The tick is "I'm done typing" — it folds the panel away. The value is
       already held by the input; the round is what actually saves it. */
    root.querySelectorAll("[data-logdone]").forEach(function (b) {
      b.addEventListener("click", function () {
        var ix = b.getAttribute("data-logdone");
        var panel = container.querySelector('[data-logpanel="' + ix + '"]');
        var t = container.querySelector('[data-logtoggle="' + ix + '"]');
        if (panel) panel.hidden = true;
        if (t) t.setAttribute("aria-expanded", "false");
      });
    });
    root.querySelectorAll("[data-repsdone]").forEach(function (b) {
      b.addEventListener("click", function () {
        var ix = b.getAttribute("data-repsdone");
        var box = container.querySelector('[data-repsbox="' + ix + '"]');
        var t = container.querySelector('[data-repstoggle="' + ix + '"]');
        if (box) box.hidden = true;
        if (t) t.setAttribute("aria-expanded", "false");
      });
    });
    root.querySelectorAll("[data-repsreset]").forEach(function (b) {
      b.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var ix = b.getAttribute("data-repsreset");
        var inp = container.querySelector('[data-r="' + ix + '"]');
        var line = container.querySelector('[data-target-for="' + ix + '"]');
        if (inp && line) { inp.value = line.getAttribute("data-target") || ""; syncTarget(ix); UI.bump(line.querySelector("[data-target-n]")); }
      });
    });
    // The folded button and the big target line both mirror what is typed, so
    // closing the panel never hides a change you just made.
    root.querySelectorAll("[data-w]").forEach(function (inp) {
      inp.addEventListener("input", function () { syncChip(inp.getAttribute("data-w")); });
    });
    // − / +: 1 kg from whatever is in the box, never below 0; 20.5 + 1 = 21.5.
    // Focus stays on the button, so the phone keyboard does not pop up.
    root.querySelectorAll("[data-wstep]").forEach(function (b) {
      b.addEventListener("click", function () {
        var inp = container.querySelector('[data-w="' + b.getAttribute("data-for") + '"]');
        var cur = window.App.kg(inp.value) || 0;
        inp.value = String(Math.min(999, Math.max(0, Math.round((cur + +b.getAttribute("data-wstep")) * 100) / 100)));
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        UI.bump(container.querySelector('[data-kg="' + b.getAttribute("data-for") + '"] .kg__num'));
      });
    });
    root.querySelectorAll("[data-r]").forEach(function (inp) {
      inp.addEventListener("input", function () { syncTarget(inp.getAttribute("data-r")); });
    });
    root.querySelectorAll("[data-hold]").forEach(function (b) {
      b.addEventListener("click", function () { startHold(step.items[+b.getAttribute("data-hold")], b); });
    });
  }

  /* One small moving tile, shared by the warm-up grid, Tabata and the rest
     screen. A button that opens the movement big; `still` (inside a dialog,
     where nothing else is bound) is a plain tile. `reps` goes in bold before
     the name when given. */
  function moveThumb(m, still) {
    var img = preview(m.id), tag = still ? "div" : "button";
    return "<" + tag + ' class="thumb"' + (still ? "" : ' type="button" data-zoom="' + esc(m.id) + '"') + ">" +
      (img ? '<img src="' + img + '" alt="" loading="lazy">' : '<span class="thumb__none"></span>') +
      '<span class="thumb__name">' + (m.reps ? "<b>" + esc(m.reps) + "</b> " : "") + window.App.cueHTML(m.name) + "</span></" + tag + ">";
  }

  /* The whole workout from any runner screen (Javier, 15 Sep 2026: "at any
     time … the full day program, what I've done and what's missing"): tap
     the title. The same sections as View workout (App.sessionSections,
     session.js) with a line per part: done, now, to do. Read from where you
     are in the steps, not from what was logged, so a skipped block reads
     done. Read-only, over the runner, which keeps going underneath: a rest
     timer keeps counting. */
  function partStatus(letter) {
    var seg = state.segments.indexOf(letter);
    if (seg === -1) return "";
    var cur = state.steps[state.i], total = 0, done = 0;
    state.steps.forEach(function (st, n) {
      if (st.seg !== seg || st.kind === "rest") return;
      total++;
      if (n < state.i) done++;
    });
    // Class names written out whole, so scripts/check_css.py can see them used.
    var cls = "", text, icon = "";
    if (cur.seg === seg) {
      cls = " vstatus--now";
      text = cur.kind === "round" ? "Now · round " + cur.round + " of " + cur.rounds
        : cur.kind === "rest" ? "Now · resting, then round " + (done + 1) + " of " + total : "Now";
    } else if (total && done === total) { cls = " vstatus--done"; text = window.App.DONE; }      // "Done ✓", as everywhere
    else if (done) text = done + " of " + total + " rounds done";
    else text = "To do";
    return '<p class="vstatus' + cls + '">' + icon + esc(text) + "</p>";
  }
  function showOverview() {
    var session = window.App.sessionByKey(state.key);       // a plan session, a cardio day or a ride
    if (!session || !window.App.sessionSections) return;
    var ov = document.createElement("div");
    ov.className = "overview";
    ov.innerHTML = '<div class="overview__inner">' +
        '<div class="row overview__bar"><div class="grow">' +
          '<div class="eyebrow">' + esc(window.App.sessionKicker(session)) + "</div>" +
          '<h1 class="overview__title">' + esc(state.title) + "</h1></div>" +
        '<button class="btn btn--ghost btn--quit" type="button" data-close aria-label="Close">' + ICONS.xmark + "</button></div>" +
        window.App.sessionSections(session, { status: partStatus }) +
      "</div>";
    var release, closing = false;
    function close() { if (closing) return; closing = true; release(); UI.leave(ov, function () { ov.remove(); }); }
    ov.querySelector("[data-close]").addEventListener("click", close);
    ov.querySelectorAll("[data-zoom]").forEach(function (b) {
      b.addEventListener("click", function () { zoom(b.getAttribute("data-zoom")); });
    });
    release = UI.overlay(ov, state.title, close, close);
    UI.enter(ov, "rise");
  }

  function zoom(id) { var e = P.exercises[id] || {}; UI.zoomImage(preview(id), window.App.cueText(e.name || ""), e.youtube_id); }

  /* Timed hold (30″ plank…): takes over the whole screen, like the rest timer
     but orange — you can't read a small button face-down in a plank. A 3-2-1
     "get ready" first, so there's time to get into position after the tap.
     Per-side holds offer side 2 on the same screen. */
  function startHold(it, btn) {
    Sound.unlock();
    if (countdown) { countdown.stop(); countdown = null; }
    var sides = it.exercise.per_side ? 2 : 1, side = +btn.getAttribute("data-side") || 1;
    var C = UI.TIMER_LEN, total = it.target.n;
    var ov = document.createElement("div");
    ov.className = "hold-screen";
    ov.innerHTML =
      // Hero number (30 Dec 2026): what it is and which side, the seconds over
      // their bar, then the movement it times (every timer shows it) and its name.
      '<div class="stageline"><div class="stageline__label" id="hp"></div><div class="stageline__side" id="hsd"></div></div>' +
      '<div class="timerface timerface--hold"><div class="timerface__num" id="ht" role="timer"></div>' + UI.timerBar("harc") + "</div>" +
      (preview(it.exercise.id) ? '<img class="hold-screen__gif" src="' + preview(it.exercise.id) + '" alt="">' : "") +
      '<div class="hold-screen__name">' + window.App.cueHTML(it.exercise.name) + "</div>" +
      '<div class="hold-screen__actions" id="ha"></div>';
    var release = UI.overlay(ov, "Hold timer", function () { close(false); }), closing = false;
    UI.enter(ov, "rise");
    var ht = ov.querySelector("#ht"), hp = ov.querySelector("#hp"), ha = ov.querySelector("#ha"), arc = ov.querySelector("#harc"), hsd = ov.querySelector("#hsd");

    function actions(html) {
      ha.innerHTML = html;
      ha.querySelectorAll("[data-h]").forEach(function (b) {
        b.addEventListener("click", function () {
          var a = b.getAttribute("data-h");
          if (a === "stop" || a === "close") close(a === "close");
          else if (a === "next") { side++; btn.setAttribute("data-side", side); lead(); }
        });
      });
    }
    function close(finished) {
      if (closing) return;
      closing = true;
      if (countdown) { countdown.stop(); countdown = null; }
      release(); UI.leave(ov, function () { ov.remove(); });
      if (finished) { btn.classList.add("is-done"); btn.textContent = "Done ✓"; }
      else if (side > 1 && side <= sides) { btn.innerHTML = ICONS.play + "Side " + side; }
    }
    function lead() {
      hsd.textContent = sides > 1 ? "Side " + side + " of " + sides : "";
      ov.classList.remove("is-holding", "is-done");
      hp.textContent = "Get ready"; arc.style.strokeDashoffset = "0";
      actions('<button class="btn btn--ghost" data-h="stop">Cancel</button>');
      countdown = new Countdown(3, { cues: false,
        onTick: function (l) { ht.textContent = l > 0 ? String(l) : ""; if (l > 0) { Sound.count(); UI.bump(ht); } },
        onDone: function () { countdown = null; Sound.go(); hold(); } });
    }
    function hold() {
      ov.classList.add("is-holding");
      hp.textContent = "Hold";
      actions('<button class="btn btn--ghost" data-h="stop">Stop</button>');
      countdown = new Countdown(total, { endSound: Sound.done,
        onTick: function (l, t) { ht.textContent = String(l); arc.style.strokeDashoffset = String(C * (1 - l / t)); UI.timerCue(ht, "work", t, l); },
        onDone: function () {
          countdown = null; ov.classList.remove("is-holding"); ov.classList.add("is-done");
          if (side < sides) {
            hp.textContent = "Side " + side + " done ✓"; ht.textContent = "✓";
            actions('<button class="btn btn--ghost" data-h="stop">Close</button><button class="btn btn--primary" data-h="next">Start side ' + (side + 1) + "</button>");
          } else {
            hp.textContent = "Done ✓"; ht.textContent = "✓";
            actions('<button class="btn btn--primary btn--block" data-h="close">Back to the round</button>');
            setTimeout(function () { if (document.body.contains(ov)) close(true); }, 1800);
          }
        } });
    }
    lead();
  }

  // ---------------------------------------------------------------- rest
  function renderRest(step) {
    var C = UI.TIMER_LEN;
    container.innerHTML = header(step, "Block " + step.block + " · rest") + restBody(step);
    bind(step);
    var t = document.getElementById("t"), arc = document.getElementById("arc");
    var phases = [{ kind: "rest", sec: step.seconds }], from = restorePoint(phases);
    if (from && from.done) { go(1); return; }            // the rest ran out while the app was away
    runPhases(phases, {
      onTick: function (l, total) {
        t.textContent = restClock(l);
        arc.style.strokeDashoffset = String(C * (1 - l / total));
        UI.timerCue(t, "rest", total, l);                // halfway, 10 sec left, 3 · 2 · 1
      },
      onDone: function () { Sound.go(); go(1); },        // the next round starts
    }, from);
  }
  /* The size class of a big number, by how many characters it shows: "45",
     "1:30", "12:00", "1:02:33" (the same steps UI.timerCue sets as it runs). */
  function faceClass(text) {
    return text.length >= 7 ? " is-long is-hours" : text.length >= 5 ? " is-long" : text.length >= 4 ? " is-clock" : "";
  }
  function restClock(l) { return l >= 60 ? Math.floor(l / 60) + ":" + String(l % 60).padStart(2, "0") : String(l); }
  /* Coming up, on the rest screen (Javier, 15 Sep 2026): the next round and,
     smaller, the round after it; a tap on that opens its details with
     previews. Which of the two gets pictures: see restBody.
     "Round" means any screen with movements (a round or a Tabata); rests in
     between are skipped. A rest only ever sits between two rounds of one
     block, so "next" always exists; "after that" is missing only when the
     session ends. */
  function upcomingFrom(n) {
    for (; n < state.steps.length; n++) {
      var k = state.steps[n].kind;
      if (k === "round" || k === "tabata" || k === "intervals") return n;
    }
    return -1;
  }
  function movesOf(s) {
    if (s.kind === "intervals") return s.exercises.map(function (m) { return { id: m.id, name: m.name, reps: window.App.repsLabel(m) }; });
    if (s.kind === "tabata") return s.tabata.exercises.map(function (m) { return { id: m.id, name: m.name }; });
    return s.items.map(function (it) {
      var t = it.target;
      return { id: it.exercise.id, name: it.exercise.name, reps: t.n === "" ? "" : (t.n + " " + t.unit).trim() };
    });
  }
  // "Round 3 of 3" inside the block you are resting in, with the block otherwise.
  function upTitle(s, block) {
    if (s.kind === "intervals") return s.blockName;
    var head = s.block === block ? "" : "Block " + s.block + " · ";
    return s.kind === "tabata" ? head + "Tabata" : head + (head ? "round " : "Round ") + s.round + " of " + s.rounds;
  }
  function showUpcoming(s) {
    var tb = s.kind === "tabata" ? s.tabata : null;
    UI.info({ title: upTitle(s, null), ok: "Close",
      html: '<p class="dim">' + window.App.cueHTML(tb ? tb.name : s.blockName) +
          (tb ? " · " + window.App.durHTML(tb.work_seconds) + " work · " + window.App.durHTML(tb.rest_seconds) + " rest · " + (tb.cycles || 8) + " cycles" : "") + "</p>" +
        '<div class="thumb-grid thumb-grid--2">' + movesOf(s).map(function (m) { return moveThumb(m, true); }).join("") + "</div>" });
  }
  /* Pictures only for what you have NOT just been doing (Javier, 8 Oct 2026):
     another round of the block you are resting in is a line of names and
     reps — you know what it looks like — and the previews go to the block
     that follows, so you can get ready for it. One set of pictures per
     screen, so the number and the buttons still fit a 375×812 phone. */
  function restBody(step) {
    var ni = upcomingFrom(state.i + 1), next = ni === -1 ? null : state.steps[ni];
    var ai = next ? upcomingFrom(ni + 1) : -1, after = ai === -1 ? null : state.steps[ai];
    /* Up next is always in pictures (Javier, 30 Dec 2026: "on every timer a
       thumbnail of the exercise that needs to be done"), also when it is the
       same round again. What follows it is one line that opens its details:
       two grids don't fit one screen. */
    function grid(s) { return '<div class="thumb-grid rest__grid">' + movesOf(s).map(function (m) { return moveThumb(m); }).join("") + "</div>"; }
    return '<section class="rest">' +
        // What this screen is, on its first line, as on every other timed screen.
        '<div class="stageline"><span class="stageline__label is-rest">Rest</span></div>' +
        // is-clock from the first paint: "1:30" at the two-digit size is wider than the screen.
        '<div class="timerface' + (step.seconds >= 60 ? " is-clock" : "") + '"><div class="timerface__num" id="t" role="timer">' + restClock(step.seconds) + "</div>" + UI.timerBar("arc") + "</div>" +
        (next ? '<div class="rest__up"><div class="eyebrow">Up next · ' + esc(upTitle(next, step.block)) + "</div>" +
          grid(next) + "</div>" : "") +
        (after
          ? '<button class="rest__after" type="button" data-after="' + ai + '" aria-haspopup="dialog">' +
              '<span class="rest__after-text"><span class="rest__after-label">After that · ' + esc(upTitle(after, step.block)) + "</span>" +
              '<span class="rest__after-names">' + movesOf(after).map(function (m) { return window.App.cueHTML(m.name); }).join(" + ") + "</span></span>" +
              ICONS.chevronRight + "</button>"
          : next ? '<div class="rest__after rest__after--end"><span class="rest__after-label">After that · end of session</span></div>' : "") +
        // Back returns to the round just finished (go(-1)), its logged values kept.
        '<div class="rest__actions"><button class="btn btn--ghost" data-act="back">Back</button>' +
        '<button class="btn btn--ghost" data-act="extend" aria-label="Add 30 seconds">+30 sec</button>' +
        '<button class="btn btn--primary" data-act="skip">Skip →</button></div>' +
      "</section>";
  }


  // ---------------------------------------------------------------- tabata
  function tabataBody(step) {
    var tb = step.tabata, moves = tb.exercises, cycles = tb.cycles || 8;
    /* Before it starts, in the order it runs (Javier, 30 Dec 2026): the label
       and the cycles on one line, the big number, a segment per cycle (all
       still to come), the movements; the buttons at the bottom. */
    return '<section class="tabata" id="tab">' +
        '<div class="stage">' +
          '<div class="stageline"><div class="stageline__label">Ready</div>' +
            '<div class="stageline__side">' + cycles + " cycles · " + window.App.dur(cycles * tb.work_seconds + (cycles - 1) * tb.rest_seconds) + " · alternating</div></div>" +
          '<div class="timerface timerface--slash"><div class="timerface__num">' + tb.work_seconds + "/" + tb.rest_seconds + "</div></div>" +
          '<div class="tabata__cycles" aria-hidden="true">' + new Array(cycles + 1).join("<i></i>") + "</div>" +
        "</div>" +
        // The name first, "Left / right" under it: two tiles side by side keep their names on one line.
        '<div class="thumb-grid thumb-grid--2 tabata__moves">' + moves.map(function (m) {
          var img = preview(m.id);
          return '<button class="thumb" type="button" data-zoom="' + esc(m.id) + '">' +
            (img ? '<img src="' + img + '" alt="" loading="lazy">' : '<span class="thumb__none"></span>') +
            '<span class="thumb__name">' + window.App.cueHTML(m.name) + (m.per_side ? "<small>Left / right</small>" : "") + "</span></button>"; }).join("") + "</div>" +
        '<div class="stagefoot"><button class="btn btn--primary btn--big btn--block" id="tstart">Start Tabata</button>' +
          // Skip and Back side by side, as on every other step (28 Dec 2026: there was no way back from here).
          '<div class="actions actions--quiet actions--lead"><button class="btn btn--ghost btn--sm" data-act="back">Back</button>' +
          '<button class="btn btn--ghost btn--sm" data-act="skip">Skip block</button></div></div>' +
      "</section>";
  }
  function renderTabata(step) {
    var tb = step.tabata, moves = tb.exercises, cycles = tb.cycles || 8, phase = "work", cycle = 1;
    var C = UI.TIMER_LEN;
    // Before starting: both movements as reference. Once running: only the one
    // being done, big; rest phases are a plain blue screen with the countdown.
    container.innerHTML = header(step, "Block " + step.block + " · Tabata") + tabataBody(step);
    bind(step);

    function startRun(from) {
      var tab = document.getElementById("tab");
      tab.innerHTML =
        '<div class="stageline"><div class="stageline__label" id="ph"></div><div class="stageline__side" id="cy"></div></div>' +
        '<div class="timerface timerface--tabata"><div class="timerface__num" id="t" role="timer"></div>' + UI.timerBar("tarc") + "</div>" +
        // One segment per cycle: done, now, to come.
        '<div class="tabata__cycles" id="cys" aria-hidden="true">' + new Array(cycles + 1).join("<i></i>") + "</div>" +
        '<div class="tabata__gif" id="gif"></div>' +
        '<div class="tabata__move" id="mv"></div>' +
        '<div class="tabata__sides" id="sd" hidden></div>' +
        '<button class="btn btn--ghost btn--block" data-act="skip">Skip block</button>';
      tab.classList.add("is-running");
      bind(step, tab);                  // only the new body: the header is already wired
      run(from);
    }
    function show() {
      var n = moves.length || 1;
      var m = moves[(cycle - 1) % n] || {}, next = moves[cycle % n] || {};
      var ph = document.getElementById("ph"), gif = document.getElementById("gif");
      var mv = document.getElementById("mv"), cy = document.getElementById("cy"), sd = document.getElementById("sd");
      ph.textContent = phase === "work" ? "Work" : "Rest";
      [].forEach.call(document.getElementById("cys").children, function (seg, i) {
        seg.className = i < cycle - 1 ? "done" : i === cycle - 1 ? "now" : "";
      });
      // Never a bare "rest" class: that is the rest screen's layout. Written
      // out whole so scripts/check_css.py can see both used.
      ph.className = phase === "work" ? "stageline__label" : "stageline__label is-rest";
      // Work shows the movement being done; a rest shows the one coming up.
      var shown = phase === "work" ? m : next, img = preview(shown.id);
      gif.innerHTML = img ? '<img src="' + img + '" alt="">' : ""; gif.hidden = !img;
      mv.textContent = (phase === "work" ? "" : "Next: ") + window.App.cueText(shown.name || "");
      /* One side per interval (data/one_side.json, Javier 15 Sep 2026): Left
         on the left, Right on the right, the side to do filled. A movement's
         1st, 3rd… interval is left, its 2nd, 4th… right. In a rest it shows
         the side coming up, so you can get into position. */
      var sideMove = phase === "work" ? m : next, sideCycle = phase === "work" ? cycle : cycle + 1;
      if (sideMove.per_side) {
        var right = Math.floor((sideCycle - 1) / n) % 2 === 1;
        sd.innerHTML = '<span class="tabata__side' + (right ? "" : " is-on") + '">' + ICONS.arrowLeft + "Left</span>" +
          '<span class="tabata__side' + (right ? " is-on" : "") + '">Right' + ICONS.arrowRight + "</span>";
        sd.setAttribute("aria-label", (phase === "work" ? "" : "Next: ") + (right ? "right side" : "left side"));
        sd.hidden = false;
      } else { sd.hidden = true; sd.innerHTML = ""; }
      cy.textContent = "Cycle " + cycle + " of " + cycles + (cycle === cycles ? " · last round" : "");
      cy.className = cycle === cycles ? "stageline__side is-last" : "stageline__side";
      setResting(phase === "rest");
    }
    /* 8 × work with a rest between each — none after the last (Javier, 21 Sep
       2026): the Tabata ends there and the session moves straight on. */
    var phases = [];
    for (var k = 1; k <= cycles; k++) {
      phases.push({ kind: "work", sec: tb.work_seconds, cycle: k });
      if (k < cycles) phases.push({ kind: "rest", sec: tb.rest_seconds, cycle: k });
    }
    function run(from) {
      var t = document.getElementById("t"), arc = document.getElementById("tarc");
      runPhases(phases, {
        onPhase: function (p) {
          phase = p.kind; cycle = p.cycle;
          show();
          // A new interval starts with a full bar AT ONCE: with its transition on,
          // the bar would visibly refill while the new seconds already count down.
          arc.style.transition = "none"; arc.style.strokeDashoffset = "0";
          void arc.getBoundingClientRect(); arc.style.transition = "";
        },
        /* What an interval starts with. The first work follows the count-in's
           own Go!. Boxing-style: go then 3 bells start the last round, go then
           2 the one before it. */
        startCue: function (p, ix) {
          if (p.kind === "rest") Sound.rest();
          else if (ix === 0) return;
          else if (p.cycle === cycles) Sound.bells(3);
          else if (p.cycle === cycles - 1) Sound.bells(2);
          else Sound.go();
        },
        onTick: function (l, total, p) {
          t.textContent = String(l);
          arc.style.strokeDashoffset = String(C * (1 - l / total));
          UI.timerCue(t, p.kind, total, l);
        },
        onDone: function () { setResting(false); blockJingle(); go(1); },
      }, from);
    }
    /* Picked up again after leaving the app (runPhases): straight back into
       the interval it was in, no count-in; or on to the next step if its time
       ran out meanwhile. */
    var from = restorePoint(phases);
    if (from && from.done) { go(1); return; }
    if (from) { startRun(from); return; }
    // 3 · 2 · 1 · Go! first, naming the first movement so you can get into
    // position; the work's 20 sec start once Go! has gone.
    document.getElementById("tstart").addEventListener("click", function () {
      Sound.refresh();                             // fresh audio for the Tabata's cues
      countIn({ title: "Tabata · " + window.App.cueText((moves[0] || {}).name || ""), label: "Tabata starting", onEnd: function () { startRun(); } });
    });
  }

  // ---------------------------------------------------------------- intervals
  /* A cardio day's timed part (Javier, 18 Oct 2026; data/cardio.json, built
     into "intervals" blocks by build_freeco.py). One clock runs the whole
     part, phase after phase: the warm-up and cooldown (one phase, starting on
     its own), an AMRAP's sets with their rests, an EMOM's minutes, a station
     circuit's stations and rests. Rest phases are blue, like every rest.
     Sounds: 3 · 2 · 1 at the end of every phase; "go" as work starts (2 bells
     for the round before the last, 3 for the last, as in Tabata); the low dong
     as a rest starts; a chime halfway through a long work phase; the done
     jingle at the end.
     What is kept: an AMRAP's score — typed during the rest after each set, and
     for the last set on the screen at the end — and the weight used for each
     movement that takes one, on that same end screen. A part with nothing to
     record (warm-up, cooldown) moves on by itself when its time is up. */
  function scoreList(step) {
    var all = state.scores || (state.scores = {});
    return all[step.block] || (all[step.block] = []);
  }
  function scoreFor(step, set) {
    var sc = scoreList(step);
    // Every set up to this one exists: a hole (set 5 typed, 2–4 never reached)
    // is saved as null and broke every screen that reads the score.
    for (var k = 0; k < set; k++) if (!sc[k]) sc[k] = step.score.kind === "rounds_reps" ? { rounds: 0, reps: null } : { reps: null };
    return sc[set - 1];
  }
  function lastScoreFor(step, set) {
    var ls = state.lastScore && state.lastScore[step.block];
    return ls && ls[set - 1] ? ls[set - 1] : null;
  }
  function scoreText(step, x) {
    if (!x) return "";
    return step.score.kind === "rounds_reps" ? (x.rounds || 0) + " rounds + " + (x.reps || 0) + " reps"
      : (x.reps != null ? x.reps + " " + String(step.score.label || "reps").toLowerCase() : "");
  }
  /* The score boxes for one set, wherever they are shown (the rest after it,
     or the end screen). Written to state on every keystroke — nothing else
     has to remember to save them. */
  function scoreFields(step, set) {
    if (!step.score) return "";
    var x = scoreFor(step, set), last = lastScoreFor(step, set);
    var head = (step.sets > 1 ? "Set " + set + " · " : "") + (step.score.kind === "rounds_reps" ? "Your score" : step.score.label);
    var lastLine = last ? '<span class="iv-score__last">Last time: ' + esc(scoreText(step, last)) + "</span>" : "";
    if (step.score.kind === "rounds_reps") {
      return '<div class="iv-score"><span class="iv-score__head">' + esc(head) + "</span>" +
        '<span class="iv-score__row">' +
          '<input class="input input--sm input--num" inputmode="numeric" data-score-rounds="' + set + '" aria-label="Rounds" value="' + esc(x.rounds) + '"><span>rounds +</span>' +
          '<input class="input input--sm input--num" inputmode="numeric" data-score-reps="' + set + '" aria-label="Extra reps" placeholder="0" value="' + esc(x.reps == null ? "" : x.reps) + '"><span>reps</span>' +
        "</span>" + lastLine + "</div>";
    }
    // One number: the label on the left, the box on the right — the same row
    // as a weight below it, so the end screen reads as one list.
    return '<div class="iv-score iv-score--one"><label class="iv-score__head" for="sc' + set + '">' + esc(head) + "</label>" +
      '<span class="iv-score__row"><input class="input input--sm input--num" id="sc' + set + '" inputmode="numeric" data-score-reps="' + set + '"' +
        ' placeholder="—" value="' + esc(x.reps == null ? "" : x.reps) + '"></span>' + lastLine + "</div>";
  }
  function bindScore(step, root) {
    var num = window.App.count;
    root.querySelectorAll("[data-score-reps]").forEach(function (inp) {
      inp.addEventListener("input", function () { scoreFor(step, +inp.getAttribute("data-score-reps")).reps = num(inp.value); save(); });
    });
    root.querySelectorAll("[data-score-rounds]").forEach(function (inp) {
      inp.addEventListener("input", function () { scoreFor(step, +inp.getAttribute("data-score-rounds")).rounds = num(inp.value) || 0; save(); });
    });
  }
  // The movements that take a weight, for the end screen.
  function weighted(step) { return step.exercises.filter(function (m) { return !m.no_weight; }); }
  function needsRecord(step) { return !!step.score || weighted(step).length > 0; }
  function moveTile(m) { return moveThumb({ id: m.id, name: m.name, reps: window.App.repsLabel(m) }); }
  // One, two or four tiles go two across: none left alone on a row, and a
  // single one (an EMOM minute) not shrunk to a third of the width.
  function tileGrid(moves) {
    return '<div class="thumb-grid' + (moves.length <= 2 || moves.length === 4 ? " thumb-grid--2" : "") + '">' + moves.map(moveTile).join("") + "</div>";
  }

  function renderIntervals(step) {
    container.innerHTML = header(step, step.blockName + " · " + window.App.intervalsLabel(step)) + intervalsBody(step);
    bind(step);
    // Picked up again after leaving the app (runPhases): straight back in, no Start.
    var from = restorePoint(step.phases);
    if (from) { runIntervals(step, from); return; }
    if (step.autostart) {
      if (state.counting) afterCountIn = function () { runIntervals(step); };   // starts at Go!
      else runIntervals(step);
      return;
    }
    document.getElementById("ivstart").addEventListener("click", function () {
      Sound.refresh();                             // fresh audio for the cues (timer.js)
      countIn({ title: step.blockName, label: step.blockName + " starting", onEnd: function () { runIntervals(step); } });
    });
  }
  /* Before the clock starts: what this part is, every movement with its
     reps, and Start (3 · 2 · 1 · Go! first). An EMOM shows its minutes as
     they alternate, so "odd" and "even" never have to be worked out. */
  /* A part with one movement: a wide picture, then its reps and name. */
  function oneMove(m) {
    var img = preview(m.id), reps = window.App.repsLabel(m);
    return (img ? '<button class="iv-gif" type="button" data-zoom="' + esc(m.id) + '" aria-label="Show ' + esc(window.App.cueText(m.name)) + ' larger"><img src="' + img + '" alt=""></button>' : "") +
      '<div class="iv-move">' + (reps ? "<b>" + esc(reps) + "</b> " : "") + window.App.cueHTML(m.name) + "</div>" +
      (m.note ? '<div class="iv-move__note">' + esc(m.note) + "</div>" : "");
  }
  function intervalsBody(step) {
    var moves;
    if (step.format === "emom") {
      var mins = step.phases.slice(0, 2);
      moves = mins.map(function (p, i) {
        return '<div class="iv-group"><div class="eyebrow">' + (mins.length > 1 ? (i ? "Even minutes" : "Odd minutes") : "Every minute") + "</div>" +
          tileGrid(p.moves) + "</div>";
      }).join("");
    } else {
      // One movement (the Stairmaster, the bike): the same wide picture as while it runs.
      moves = step.exercises.length === 1 ? '<div class="iv-body">' + oneMove(step.exercises[0]) + "</div>" : tileGrid(step.exercises);
    }
    /* Before it starts, in the order it runs (Javier, 30 Dec 2026, as the
       Tabata's): "Ready" and the zone, the first clock as the big number, what
       to do, the movements; the buttons at the bottom. A part that starts on
       its own (the cooldown) shows only its line and movements for a moment. */
    var first = restClock(step.phases[0].sec);
    return '<section class="intervals" id="iv">' +
        (step.autostart
          ? ((step.zone || step.note) ? '<p class="iv-zone">' + esc([step.zone, step.note].filter(Boolean).join(" · ")) + "</p>" : "")
          : '<div class="stage">' +
              '<div class="stageline"><span class="stageline__label">Ready</span>' +
                (step.zone ? '<span class="stageline__side">' + esc(step.zone) + "</span>" : "") + "</div>" +
              '<div class="timerface timerface--part' + faceClass(first) + '"><div class="timerface__num">' + first + "</div></div>" +
              (step.note ? '<p class="iv-zone">' + esc(step.note) + "</p>" : "") +
            "</div>") +
        moves +
        (step.autostart ? "" :
          '<div class="stagefoot"><button class="btn btn--primary btn--big btn--block" id="ivstart">Start</button>' +
          // An optional part (a cardio day's core) says so on its Skip.
          '<div class="actions actions--quiet actions--lead"><button class="btn btn--ghost btn--sm" data-act="back">Back</button>' +
          '<button class="btn btn--ghost btn--sm" data-act="skip">' + (step.optional ? "Skip " + esc(step.blockName.toLowerCase()) + " · it’s optional" : "Skip this part") + "</button></div></div>") +
        startedLine() +
      "</section>";
  }

  function runIntervals(step, from) {
    var C = UI.TIMER_LEN;
    var iv = document.getElementById("iv");
    iv.classList.add("is-running");
    iv.innerHTML =
      '<div class="stageline" id="ph"></div>' +
      '<div class="timerface timerface--part"><div class="timerface__num" id="t" role="timer"></div>' + UI.timerBar("tarc") + '</div>' +
      '<div class="iv-body" id="ivb"></div>' +
      '<p class="iv-next" id="nx"></p>' +
      '<div class="iv-acts" id="iva"></div>';
    var timer = null, curSet = step.sets || 1, early = false;
    if (from && from.done) { complete(true); return; }      // its time ran out while the app was away
    timer = runPhases(step.phases, {
      onPhase: function (p, ix, next) {
        curSet = p.set || p.after || curSet;                // the set being done, or just done (its rest)
        paint(p, next);
        // The phase change is said out loud too (the timer itself is role=timer).
        UI.announce(p.kind === "rest" ? (p.label || "Rest") : p.label);
        setResting(p.kind === "rest");
        // A new phase starts with a full bar AT ONCE (see renderTabata).
        var arc = document.getElementById("tarc");
        arc.style.transition = "none"; arc.style.strokeDashoffset = "0";
        void arc.getBoundingClientRect(); arc.style.transition = "";
      },
      // A part that starts on its own (the cooldown) announces its first phase
      // too; one with a Start button has just had the count-in's Go!.
      startCue: function (p, ix) { if (ix > 0 || step.autostart) cue(p); },
      /* The sounds inside a phase are the Countdown's one rule (timer.js):
         3 · 2 · 1, halfway from 20 sec, the double beep at 10 sec left. */
      onTick: function (l, total, p) {
        var t = document.getElementById("t");
        t.textContent = restClock(l);
        document.getElementById("tarc").style.strokeDashoffset = String(C * (1 - l / total));
        UI.timerCue(t, p.kind, total, l);
      },
      onDone: function () { complete(); },
    }, from);

    /* Boxing-style bells where a part counts down rounds (an AMRAP's sets, the
       station circuit): 2 as the round before the last starts, 3 as the last
       one starts. Every other work phase gets "go"; a rest gets the dong. */
    function cue(p) {
      if (p.kind === "rest") { Sound.rest(); return; }
      if (step.format === "timer") return;
      var r = step.format === "amrap" ? p.set : (step.format === "stations" || step.format === "circuit") && p.station === 1 && !p.label.includes("right") ? p.round : null;
      if (r && step.rounds > 1 && r === step.rounds) Sound.bells(3);
      else if (r && step.rounds > 2 && r === step.rounds - 1) Sound.bells(2);
      else Sound.go();
    }
    function paint(p, next) {
      var ph = document.getElementById("ph"), body = document.getElementById("ivb");
      var nx = document.getElementById("nx"), acts = document.getElementById("iva");
      ph.innerHTML = '<span class="stageline__label' + (p.kind === "rest" ? " is-rest" : "") + '">' + esc(p.kind === "rest" ? p.label || "Rest" : p.label) + "</span>" +
        (p.kind === "work" && step.zone ? '<span class="stageline__side">' + esc(step.zone) + "</span>" : "");
      if (p.kind === "rest") {
        // The rest after an AMRAP set is where its score is typed.
        // …and it shows the movements coming up, like every rest.
        body.innerHTML = (p.after && step.score ? scoreFields(step, p.after) : "") +
          (next && next.moves && next.moves.length ? '<div class="iv-group"><div class="eyebrow">Up next</div>' + tileGrid(next.moves) + "</div>" : "");
        bindScore(step, body);
      } else if (p.moves.length === 1) {
        body.innerHTML = oneMove(p.moves[0]);
      } else {
        body.innerHTML = tileGrid(p.moves);
      }
      body.querySelectorAll("[data-zoom]").forEach(function (b) {
        b.addEventListener("click", function (ev) { ev.stopPropagation(); zoom(b.getAttribute("data-zoom")); });
      });
      // What comes after this phase: the rest, the next set (an AMRAP repeats
      // the same movements), or the next minute's / station's movement.
      nx.textContent = !next ? "" : next.kind === "rest" ? (next.label === "Switch" ? "Then switch · " : "Then rest ") + window.App.dur(next.sec)
        : "Next: " + (step.format === "amrap" ? next.label
            : next.moves.map(function (m) { var r = window.App.repsLabel(m); return (r ? r + " " : "") + window.App.cueText(m.name); }).join(" + "));
      // A timer can end early or run on; an AMRAP counts its rounds as you go.
      var rr = p.kind === "work" && step.score && step.score.kind === "rounds_reps";
      acts.innerHTML =
        // A tap too many is taken back with the − beside it.
        (rr ? '<div class="iv-rounds"><button class="iconbtn iconbtn--line iv-rounds__less" type="button" id="ivroundless" aria-label="One round fewer">' + ICONS.minus + "</button>" +
              '<button class="btn btn--ghost btn--big" type="button" id="ivround">' + ICONS.plus + 'Round done <span class="iv-count" id="ivcount">' + scoreFor(step, p.set).rounds + "</span></button></div>" : "") +
        (step.format === "timer"
          ? '<div class="actions"><button class="btn btn--ghost" type="button" id="ivmore">+1 min</button>' +
            '<button class="btn btn--primary btn--big" type="button" id="ivend">' + esc(step.blockName) + ' done<span class="tick">✓</span></button></div>'
          // A rest inside a part can be cut short or stretched, like any rest.
          : (p.kind === "rest" ? '<div class="actions"><button class="btn btn--ghost" type="button" id="ivrestmore" aria-label="Add 30 seconds">+30 sec</button>' +
                '<button class="btn btn--primary" type="button" id="ivrestskip">Skip →</button></div>' : "") +
            '<button class="btn btn--quiet" type="button" id="ivend">Finish this part now</button>');
      var more = document.getElementById("ivmore") || document.getElementById("ivrestmore");
      if (more) more.addEventListener("click", function () { timer.extend(more.id === "ivmore" ? 60 : 30); UI.bump(document.getElementById("t")); });
      var skipRest = document.getElementById("ivrestskip");
      if (skipRest) skipRest.addEventListener("click", function () { timer.skip(); });
      // Guarded like Done: a double tap must not land on the next screen's button.
      var ending = false;
      document.getElementById("ivend").addEventListener("click", function () {
        if (ending) return;
        function end() { ending = true; Sound.refresh(); timer.stop(); complete(); }
        // A timer's own "done" button is its normal end; cutting a WOD short asks first
        // (it sits under "Round done", and there is no way back into the part's clock).
        if (step.format === "timer") { end(); return; }
        ending = true;
        UI.confirm({ title: "Finish this part now?", body: "Its clock stops here.", confirm: "Finish", cancel: "Keep going" })
          .then(function (ok) { ending = false; if (ok) { early = true; end(); } });
      });
      var rb = document.getElementById("ivround"), rm = document.getElementById("ivroundless");
      function addRound(d) {
        var x = scoreFor(step, p.set); x.rounds = Math.max(0, (x.rounds || 0) + d); save();
        var c = document.getElementById("ivcount"); c.textContent = x.rounds; UI.bump(c);
      }
      if (rb) rb.addEventListener("click", function () { addRound(1); });
      if (rm) rm.addEventListener("click", function () { addRound(-1); });
    }
    var completed = false;
    function complete(quiet) {
      // Once only: "Finish this part now?" answered after the clock had already run out ended it twice and skipped a step.
      if (completed) return;
      completed = true;
      setResting(false);
      if (!quiet) blockJingle();
      if (!needsRecord(step)) { advance(step); return; }
      keepTimer({ done: true });         // its record screen comes back if the app is closed here
      iv.classList.remove("is-running");
      // The score asked for is the set you were in: the last one when the time ran out.
      var lastSet = step.score ? (early ? curSet : (step.sets || 1)) : 0;
      iv.innerHTML = '<div class="stageline"><span class="stageline__label">' + (early ? "Stopped early" : "Time’s up") + "</span></div>" +
        '<h2 class="iv-done__h">' + esc(step.blockName) + " done</h2>" +
        (lastSet ? scoreFields(step, lastSet) : "") +
        (weighted(step).length
          ? '<div class="iv-weights"><div class="iv-score__head">' + ICONS.dumbbell + "Weights used</div>" +
              weighted(step).map(function (m) {
                var log = step.setIds[m.id] && state.logs[step.setIds[m.id]];
                var last = state.last[m.id];
                var v = log && log.weight != null ? log.weight : last && last.weight != null ? last.weight : "";
                return '<label class="iv-weight"><span>' + window.App.cueHTML(m.name) + "</span>" +
                  '<span class="iv-score__row"><input class="input input--sm input--num" inputmode="decimal" data-ivw="' + esc(m.id) + '" placeholder="—" value="' + esc(v) + '"><span>kg</span></span></label>';
              }).join("") + "</div>"
          : "") +
        footer(step.blockName + " done ✓");
      // Back from here is this part again (its ready screen), not the part before it.
      var bk = iv.querySelector('[data-act="back"]'); if (bk) bk.setAttribute("data-act", "redo");
      bindScore(step, iv);
      bind(step, iv);                   // only the end screen: the header is already wired
    }
  }
  /* The end screen's weights → one set row per movement (round 1, like a
     movement's single weight in "Your weights"); the scores are already in
     state.scores and go with the workout row at the finish. */
  function logIntervals(step) {
    ensureWorkout();
    container.querySelectorAll("[data-ivw]").forEach(function (inp) {
      var id = inp.getAttribute("data-ivw"), m = step.exercises.find(function (x) { return x.id === id; });
      var v = window.App.kg(inp.value);
      var setId = step.setIds[id] || (step.setIds[id] = Store.uuid());
      state.logs[setId] = { weight: v, reps: typeof m.reps === "number" ? m.reps : null };
      Store.saveSet({ id: setId, workout_id: state.workoutId, user_id: state.userId, block_letter: step.block,
        round: 1, exercise_id: id, exercise_name: m.name, weight: v,
        reps: typeof m.reps === "number" ? m.reps : null, seconds: null, skipped: false, done_at: new Date().toISOString() });
    });
    save();
  }

  // ---------------------------------------------------------------- done
  /* The end of a session, laid out as the pause screen (Javier, 30 Dec 2026):
     what it is and what was logged, the session's time as the big number, its
     name and when it started; Save & finish and Back at the bottom. The time
     is the big number here, so the header's small copy of it is not shown. */
  function renderDone() {
    container.innerHTML = header(state.steps[state.i], "") + doneBody();
    container.querySelector(".head-right").style.visibility = "hidden";
    bind(state.steps[state.i]);
  }
  function doneBody() {
    var n = Object.keys(state.logs).length, clock = clockText();
    return '<section class="finish"><div class="stage">' +
        '<div class="stageline"><span class="stageline__label">Session complete</span>' +
          '<span class="stageline__side">' + n + " sets logged</span></div>" +
        '<div class="timerface' + faceClass(clock) + '"><div class="timerface__num" data-clock role="timer" aria-label="Time in this session">' + clock + "</div></div>" +
        '<h1 class="finish__title">' + esc(state.title) + "</h1>" +
        '<p class="started">' + esc(startedText()) + "</p>" +
      "</div>" +
      '<div class="stagefoot"><button class="btn btn--primary btn--big btn--block" data-act="finish">Save & finish</button>' +
        '<button class="btn btn--ghost btn--sm btn--block" data-act="back">Back</button></div></section>';
  }

  return { start: start, resume: resume, mount: mount, unmount: unmount, abandon: abandon, forget: forget, pending: pending, place: place,
           current: function () { return state; } };
})();
