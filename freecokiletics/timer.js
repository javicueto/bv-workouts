/* Timers and sound for the session runner.
 *
 * Sound is synthesised with the Web Audio API — no audio files to load or
 * cache. iOS only lets a page make sound after a user gesture, so Sound.unlock()
 * runs on every tap (see the bottom of this file), which also resumes the
 * context after iOS has suspended it. There is no keep-alive loop: nothing
 * can make a locked iPhone play a cue, which is what WakeLock is for. A cue
 * that falls due while the phone is locked or the app is behind another is
 * dropped — never queued to play later (Sound.tone).
 *
 * The cues, one meaning each, in every timer (rest, hold, Tabata, a cardio
 * day's timed parts):
 *   count    three short beeps at 3, 2, 1
 *   go       a longer rising pair: work starts
 *   bells    go, then 2 bells (the round before the last) or 3 (the last)
 *   rest     a falling pair: a rest starts
 *   halfway  one mid tone: half of a rest or a hold has gone
 *   midway   one short high tone: half of a work interval has gone
 *   tenLeft  a double beep at 10 seconds left
 *   done     a rising three-note jingle: a timed block or the session is over
 * The session intro (3 · 2 · 1 · Go!) has its own, much softer pair.
 * Every cue must be heard on the PHONE'S OWN SPEAKER over music (Javier,
 * 28 Dec 2026: "during Tabata not all sound cues work"): no pure low sine —
 * the old 330 Hz "dong" all but vanished on a phone — and nothing much
 * quieter than "go". Measured in tests/sound.spec.js.
 *
 * Mute (Javier, 13 Sep 2026): a switch in the menu, remembered on this phone —
 * once off it stays off, session after session, until switched back on. It
 * silences every tone; vibration is not sound and still works.
 */
window.Sound = (function () {
  var ctx = null, master = null;
  var createdAt = 0, closeTimer = null;
  var MUTE_KEY = "freeco.sound";              // "off" = muted; nothing stored = on
  function muted() { try { return localStorage.getItem(MUTE_KEY) === "off"; } catch (e) { return false; } }
  function setMuted(on) {
    try { if (on) localStorage.setItem(MUTE_KEY, "off"); else localStorage.removeItem(MUTE_KEY); } catch (e) {}
  }

  /* Sound is only WANTED while a session is on screen (Runner.mount / unmount,
     and the tap that starts one). Outside it, and whenever sound is muted,
     unlock() does nothing — the app never touches the phone's audio. Leaving a
     session CLOSES the context (a moment later, so the "done" jingle can end)
     rather than suspending it: a suspended context kept every tone fired
     while it was suspended and played them all at once when the next session
     resumed it. */
  /* The ONE place the page's audio category is set (Javier, 27 Oct 2026:
     "cardio days must work with Spotify; only spin rides are different").
     Every session — plan or cardio day — is "ambient", set in unlock() INSIDE
     the tap, right before the audio is built: that is how it worked before
     spin rides, and Spotify kept playing. Never set it anywhere else for a
     workout — not at app start, not on a screen change: after spin arrived,
     setting it on every screen change (outside any tap) is when the home-screen
     app started pausing Spotify. Only a spin ride that actually played changes
     it (views/spin.js) and hands "ambient" back when it stops. */
  function setSession(type) {
    try { if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch (e) {}
  }
  var wanted = false;
  function want(on) {
    wanted = !!on;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    if (!wanted && ctx) closeTimer = setTimeout(closeCtx, 1500);
  }
  function closeCtx() {
    closeTimer = null;
    var c = ctx; ctx = null; master = null;
    if (c) { try { c.close(); } catch (e) {} }
  }
  function createCtx() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    createdAt = Date.now();
    /* Every tone goes through one chain: a master level, a low-pass that
       takes the piercing top off the square / sawtooth cues (Javier, 16 Sep
       2026: "a super high sound" in headphones), and a limiter so that two
       cues landing together can never be louder than one. */
    master = ctx.createGain(); master.gain.value = 0.8;
    var lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3000; lp.Q.value = 0.7;
    var lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -8; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.1;
    master.connect(lp).connect(lim).connect(ctx.destination);
    /* iOS interrupts the audio (a call, another app's sound, the lock screen)
       without any tap to notice it. Ask for it back at once: a Tabata or a
       long cardio part has no tap for minutes, and until this every cue in
       it was dropped. A refused resume changes nothing; the next tap still
       rebuilds the audio (unlock). */
    var mine = ctx;
    mine.onstatechange = function () {
      if (ctx === mine && mine.state !== "running" && wanted && !muted() && document.visibilityState === "visible") resume();
    };
    // Playing a silent buffer inside the gesture is what grants audio on iOS.
    var b = ctx.createBuffer(1, 1, 22050), src = ctx.createBufferSource();
    src.buffer = b; src.connect(ctx.destination); src.start(0);
  }
  function resume() {
    if (!ctx || ctx.state === "running") return;
    try { ctx.resume().catch(function () {}); } catch (e) {}
  }

  /* MUST run inside a user gesture (a tap) — iPhone refuses to start audio at
     any other moment. It runs on every tap anywhere in the app (listeners at
     the bottom of this file). Locking the phone or switching app puts the
     context in "interrupted"; coming back, onVisible() below resumes it. A
     tap that finds it not running builds a NEW one on the spot (Javier,
     18 Sep 2026: sound came back only after a trip to the background): iOS
     can refuse to resume an interrupted context for as long as it likes, and
     a tap is the one moment a fresh one is always allowed. A context under a
     second old is left to finish starting. */
  function unlock() {
    if (!wanted || muted()) return;
    /* "ambient", NEVER "playback" (Javier, 14 Sep 2026): "playback" makes iOS
       treat the app as a music player, and only one plays at a time — opening
       Cokiletics stopped Spotify and YouTube. "ambient" mixes the cues over
       whatever is playing. The cost: iOS then obeys the ring/silent switch, so
       with the phone on silent the cues are silent (iPhone web apps cannot
       vibrate either), and iOS cuts ambient sound while the phone is locked.
       Music that keeps playing matters more. */
    setSession("ambient");
    if (ctx && ctx.state !== "running" && Date.now() - createdAt > 1000) closeCtx();
    if (!ctx) createCtx();
    resume();
  }
  function onVisible() {
    if (document.visibilityState === "visible" && wanted && !muted()) resume();
  }
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);

  /* The pause screen's Test (Javier, 16 Sep 2026: "a button to restart the
     sounds in case they are not working"). It runs inside that tap, the one
     moment iPhone always lets audio start: throws the audio away, builds it
     fresh and plays one short beep, so the same tap repairs and proves it.
     Does nothing when muted or outside a session. */
  function repair() {
    if (!refresh()) return false;
    play("test");
    return true;
  }
  /* Refresh (Javier, 18 Sep 2026: "the action of marking an exercise as done
     also triggers a sort of refresh for sound"). After a lock, or another
     app's audio, iOS can leave the audio interrupted — or claiming to run
     while making no sound, which no check can see. The session's key taps
     (Done, Start Tabata, Resume) rebuild it inside the tap, so the next cue
     is heard. Skipped when the audio was built under a second ago: the same
     tap's unlock() just did it. */
  function refresh() {
    if (!wanted || muted()) return false;
    if (ctx && ctx.state === "running" && Date.now() - createdAt < 1000) return true;
    closeCtx();
    unlock();
    return true;
  }
  /* Sound should be playing and can't: wanted, not muted, but the audio has
     not been running for over 2 seconds, so every cue is being dropped. The
     session's Pause button shows a dot while this is true (runner.js). */
  function stuck() {
    return wanted && !muted() && !!ctx && ctx.state !== "running" && Date.now() - createdAt > 2000;
  }

  function tone(freq, seconds, gain, type, when) {
    if (!ctx || muted()) return;             // every cue goes through here, so mute covers them all
    /* A cue fired while the context is not running is DROPPED, not queued.
       While the phone is locked or the app is in the background iOS freezes
       the audio clock: every tone scheduled then lands on the same instant
       and all play together, stacked, the moment the context runs again —
       the loud burst on coming back (Javier, 16 Sep 2026). A context made in
       the last two seconds is the exception: it is still starting up, and its
       first cue (the session's 3 · 2 · 1) must not be lost. Nothing fired
       while hidden can be heard anyway. */
    if (document.visibilityState === "hidden") return;
    if (ctx.state !== "running" && Date.now() - createdAt > 2000) {
      /* Not running — but if it comes back within a moment the cue is still
         on time, so ask and play it then. This is the first cue after a
         return to the app (the countdown's catch-up tick fires before the
         resume has finished) and any cue after an interruption. Later than
         that it is dropped, as above. Offsets keep their distance. */
      var c = ctx, offset = when ? Math.max(0, when - c.currentTime) : 0, asked = Date.now();
      try {
        c.resume().then(function () {
          if (ctx === c && c.state === "running" && Date.now() - asked < 400) tone(freq, seconds, gain, type, c.currentTime + offset);
        }, function () {});
      } catch (e) {}
      return;
    }
    var t = Math.max(when || 0, ctx.currentTime);
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = type || "sine";
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain == null ? 0.5 : gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + seconds + 0.02);
  }

  /* Every cue as data: [frequency Hz, seconds, level, wave, starts after s].
     One table, so a cue sounds the same wherever it is played, and so the
     loudness test (tests/sound.spec.js) measures exactly what the phone
     plays. Triangle waves at these pitches carry on a phone speaker; a pure
     sine at 330 Hz (the old rest "dong") did not. */
  var CUES = {
    count:      [[1046, 0.10, 0.5, "square", 0]],
    go:         [[1318, 0.50, 0.6, "sawtooth", 0], [1760, 0.45, 0.4, "sawtooth", 0.12]],
    rest:       [[988, 0.22, 0.55, "triangle", 0], [659, 0.34, 0.55, "triangle", 0.2]],
    halfway:    [[659, 0.50, 0.55, "triangle", 0]],
    midway:     [[880, 0.18, 0.55, "triangle", 0]],
    tenLeft:    [[880, 0.12, 0.5, "square", 0], [880, 0.12, 0.5, "square", 0.18]],
    // A struck bell: a few inharmonic partials that ring and fade.
    bell:       [[988, 0.9, 0.5, "sine", 0], [1976, 0.6, 0.2, "sine", 0], [2727, 0.4, 0.12, "sine", 0]],
    done:       [[784, 0.15, 0.5, "sine", 0], [988, 0.15, 0.5, "sine", 0.15], [1318, 0.4, 0.5, "sine", 0.3]],
    // The session intro: soft blips, a fraction of the timer cues' level
    // (Javier: "subtle").
    introCount: [[880, 0.09, 0.12, "sine", 0]],
    introGo:    [[1175, 0.22, 0.14, "sine", 0], [1568, 0.32, 0.11, "sine", 0.1]],
    test:       [[880, 0.14, 0.45, "sine", 0]],
  };
  // What a phone with a motor does alongside (Android; an iPhone web app cannot vibrate).
  var BUZZ = { count: 40, go: [120, 40, 200], rest: [60, 40, 60], halfway: 80, midway: 30,
               tenLeft: [60, 60, 60], done: [80, 40, 80, 40, 160] };
  function play(name, after) {
    if (BUZZ[name] && !after && navigator.vibrate) { try { navigator.vibrate(BUZZ[name]); } catch (e) {} }
    if (!ctx) return;
    var t0 = ctx.currentTime + (after || 0);
    CUES[name].forEach(function (c) { tone(c[0], c[1], c[2], c[3], t0 + c[4]); });
  }
  function cue(name) { return function () { play(name); }; }

  return {
    unlock: unlock,
    want: want,
    setSession: setSession,
    /* What the phone actually reports (Javier, 27 Oct 2026: Spotify still
       stopped). Without navigator.audioSession the page cannot ask iOS to mix
       with other audio at all, and Web Audio then pauses the music. */
    mixInfo: function () {
      var s = navigator.audioSession;
      return { supported: !!s, type: s ? s.type : null };
    },
    state: function () { return ctx ? ctx.state : "not started"; },
    repair: repair,
    refresh: refresh,
    stuck: stuck,
    muted: muted,
    toggleMuted: function () { setMuted(!muted()); return muted(); },
    CUES: CUES,
    introCount: cue("introCount"),
    introGo: cue("introGo"),
    count: cue("count"),            // 3, 2, 1
    go: cue("go"),                  // work starts
    rest: cue("rest"),              // a rest starts
    halfway: cue("halfway"),        // half a rest or a hold gone
    midway: cue("midway"),          // half a work interval gone
    tenLeft: cue("tenLeft"),
    done: cue("done"),
    // Boxing-style, AFTER "go" (Javier, 28 Dec 2026: every work start gets its
    // go): 3 bells as the last round starts, 2 as the round before it starts.
    bells: function (n) {
      play("go");
      for (var k = 0; k < n; k++) play("bell", 0.6 + k * 0.3);
    },
  };
})();

/* Countdown built on the wall clock, not on accumulated setTimeout drift, so
   it stays honest if the tab is throttled. onTick(secondsLeft) fires once per
   second; onDone when it hits zero. Cues fire from inside the tick.

   A phone that locks, or switches app, freezes timers entirely; the deadline
   does not move. On coming back the countdown re-reads the clock at once, so
   the display is right and — if the rest ended meanwhile — the end cue and
   onDone fire immediately instead of up to 100ms plus whatever iOS held back.
   No timer can make a locked iPhone play a sound; that is what WakeLock is
   for. Mid-way cues that were missed while frozen are skipped, not replayed. */
/* The cues inside a countdown — ONE rule for every timer (a rest, a hold, a
   Tabata interval, a cardio day's phase): 3 · 2 · 1 at the end; halfway through
   anything of 20 sec or more (its own tone for work and for rest); the double
   beep at 10 sec left when that is not also the halfway second. o.kind says
   which it is ("work" or "rest", rest by default); o.total is the phase's full
   length when the countdown starts part-way through (a timer picked up again
   after leaving the app), so the halfway point and the ring stay right. */
window.Countdown = function (totalSeconds, opts) {
  var o = opts || {};
  var end = Date.now() + totalSeconds * 1000;
  var left = totalSeconds;
  var full = o.total || totalSeconds;
  var fired = {};
  var handle = null;
  var self = this;

  function fire(name, fn) { if (!fired[name]) { fired[name] = true; fn && fn(); } }

  function tick() {
    if (handle) { clearTimeout(handle); handle = null; }
    var now = Date.now();
    var l = Math.max(0, Math.ceil((end - now) / 1000));
    if (l !== left) {
      left = l;
      if (o.cues !== false) {
        var cue = Countdown.cueFor(o.kind || "rest", full, l);
        if (cue) fire(cue + l, Sound[cue]);
      }
      o.onTick && o.onTick(l, full);
      // endSound: null = the caller plays what the next thing starts with.
      if (l === 0) { self.stop(); if (o.cues !== false && o.endSound !== null) (o.endSound || Sound.go)(); o.onDone && o.onDone(); return; }
    }
    handle = setTimeout(tick, 100);
  }
  function onVisible() { if (document.visibilityState === "visible" && handle) tick(); }

  this.stop = function () {
    if (handle) { clearTimeout(handle); handle = null; }
    document.removeEventListener("visibilitychange", onVisible);
  };
  this.extend = function (seconds) { end += seconds * 1000; full += seconds; fired = {}; };
  this.left = function () { return left; };
  /* Pause holds the time left; resume moves the deadline by however long the
     pause lasted, so a paused rest picks up exactly where it stopped (the
     session's Pause, runner.js, 15 Sep 2026). */
  var heldMs = null;
  this.pause = function () {
    if (heldMs !== null) return;
    heldMs = Math.max(0, end - Date.now());
    if (handle) { clearTimeout(handle); handle = null; }
  };
  this.resume = function () {
    if (heldMs === null) return;
    end = Date.now() + heldMs; heldMs = null;
    handle = setTimeout(tick, 100);
  };
  o.onTick && o.onTick(left, full);
  document.addEventListener("visibilitychange", onVisible);
  handle = setTimeout(tick, 100);
};

/* Keep the screen on for the length of a session. If the phone locks, no timer
   can make a sound, so this is what makes the rest cues reliable in practice.
   Re-acquired when the app comes back to the foreground. */
Countdown.cueFor = function (kind, total, l) {
  if (l <= 3 && l > 0) return "count";
  if (total >= 20 && l === Math.round(total / 2)) return kind === "work" ? "midway" : "halfway";
  if (l === 10 && total > 13) return "tenLeft";
  return null;
};

window.WakeLock = (function () {
  var lock = null;
  var wanted = false;
  async function acquire() {
    if (!wanted || !("wakeLock" in navigator)) return;
    try { lock = await navigator.wakeLock.request("screen"); } catch (e) { lock = null; }
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") acquire();
  });
  return {
    on:  function () { wanted = true; acquire(); },
    off: function () { wanted = false; if (lock) { lock.release().catch(function () {}); lock = null; } },
  };
})();

/* Every tap keeps audio alive DURING a session — see Sound.unlock, which does
   nothing outside one. iOS only lets audio start inside a tap, and the tap that
   starts a session (Start, Do it again, Resume) lands before the session screen
   exists, so that tap itself asks for sound. Capture phase, so it runs before
   any handler that might navigate away. */
["touchend", "click", "keydown"].forEach(function (type) {
  document.addEventListener(type, function (e) {
    var t = e.target && e.target.closest ? e.target.closest('a[href^="#/run/"], #resume-go') : null;
    if (t) Sound.want(true);
    Sound.unlock();
  }, { capture: true, passive: true });
});
