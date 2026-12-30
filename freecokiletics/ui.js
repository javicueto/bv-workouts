/* In-app dialogs and toasts, replacing the browser's confirm() / alert() —
 * which look like system errors, and on iPhone show the site address as their
 * title. Shared by runner.js and app.js.
 *
 *   UI.confirm({ title, body, confirm: "Delete", cancel: "Keep", danger: true })
 *     → Promise<boolean>
 *   UI.toast("Saved: 52 min, 18 sets")
 *   UI.announce("History")                → the screen reader's live region
 *   UI.overlay(el, "Hold timer", close)   → dialog semantics + Escape + focus
 */
window.UI = (function () {
  /* THE escape for markup built from strings. ui.js loads before store,
     runner and app, which take it as `var esc = UI.esc` — one copy, not
     three that could drift apart. */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* What a change of screen must close (app.js calls dismissAll on every
     route): a dialog or a full-screen layer left open over the NEXT screen
     kept working on the old one — "Delete this workout?" over History, the
     pause screen over Home. Each registers how to close itself. */
  var layers = [];
  function onLeave(fn) {
    layers.push(fn);
    return function () { var i = layers.indexOf(fn); if (i > -1) layers.splice(i, 1); };
  }
  function dismissAll() { layers.splice(0).forEach(function (fn) { try { fn(); } catch (e) {} }); }
  // When the last tap happened, on the clock every event carries (for the double-tap guard below).
  var lastTap = -1e9;
  document.addEventListener("click", function (e) { if (e.detail > 0) lastTap = e.timeStamp; }, true);

  /* Resolves true (the action), false (the other button) or null (dismissed:
     a tap outside, Escape, or the screen changed). Callers that offer a real
     second choice — "Resume the other session" — tell false from null. */
  function confirm(o) {
    o = o || {};
    return new Promise(function (resolve) {
      var yes = o.confirm || "OK", no = o.cancel || "Cancel";
      // Long labels stack: a button's words never wrap and never run off the sheet.
      var stack = yes.length > 12 || no.length > 12;
      var back = document.createElement("div");
      back.className = "sheet-back";
      back.innerHTML =
        '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-t">' +
          '<h2 id="sheet-t">' + esc(o.title || "Are you sure?") + "</h2>" +
          (o.body ? '<p class="dim">' + esc(o.body) + "</p>" : "") +
          '<div class="sheet__actions' + (stack ? " sheet__actions--stack" : "") + '">' +
            '<button class="btn btn--ghost" data-v="0">' + esc(no) + "</button>" +
            '<button class="btn ' + (o.danger ? "btn--danger" : "btn--primary") + '" data-v="1">' + esc(yes) + "</button>" +
          "</div>" +
        "</div>";
      var prevFocus = document.activeElement, closed = false, openedBy = lastTap;      // the tap that asked for this dialog
      var off = onLeave(function () { close(null); });
      function close(v) {
        if (closed) return;
        closed = true; off();
        back.classList.remove("in");
        document.removeEventListener("keydown", onKey, true);
        setTimeout(function () { back.remove(); if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus(); }, 180);
        resolve(v);
      }
      function onKey(e) { if (e.key === "Escape") { e.preventDefault(); close(null); } }
      back.addEventListener("click", function (e) {
        /* The second tap of a double tap lands where the dialog has just
           opened — on "Discard", under the thumb that asked for it. A tap
           within 400 ms of the one that opened it is not an answer.
           (Keyboard and scripted clicks carry no tap and are let through.) */
        if (e.detail > 0 && e.timeStamp - openedBy < 400) return;
        var b = e.target.closest("[data-v]");
        if (b) close(b.getAttribute("data-v") === "1");
        else if (e.target === back) close(null);           // tap outside = neither
      });
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(back);
      requestAnimationFrame(function () { back.classList.add("in"); });
      // Focus the safe choice for destructive actions, the action otherwise.
      back.querySelector(o.danger ? '[data-v="0"]' : '[data-v="1"]').focus();
    });
  }

  /* A sheet with rich content and one button — for instructions. `html` is
     trusted markup built by the app, never user text. */
  function info(o) {
    o = o || {};
    return new Promise(function (resolve) {
      var back = document.createElement("div");
      back.className = "sheet-back";
      back.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-t">' +
        '<h2 id="sheet-t">' + esc(o.title || "") + "</h2>" + (o.html || "") +
        '<button class="btn btn--primary btn--block" data-v="1">' + esc(o.ok || "Got it") + "</button></div>";
      var closed = false, off = onLeave(function () { close(); });      // goes away with its screen (dismissAll)
      function close() {
        if (closed) return;
        closed = true; off();
        back.classList.remove("in"); document.removeEventListener("keydown", onKey, true); setTimeout(function () { back.remove(); }, 180); resolve();
      }
      function onKey(e) { if (e.key === "Escape") close(); }
      back.addEventListener("click", function (e) { if (e.target.closest("[data-v]") || e.target === back) close(); });
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(back);
      requestAnimationFrame(function () { back.classList.add("in"); });
      back.querySelector("[data-v]").focus();
    });
  }

  /* One line into the page's only live region, so a screen reader hears
     where it is after a navigation without the whole screen being re-read. */
  function announce(text) {
    var el = document.getElementById("announce");
    if (!el) return;
    el.textContent = "";                 // same text twice must still announce
    setTimeout(function () { el.textContent = text; }, 30);
  }

  /* The one way to put something OVER the app: a full-screen element that is
     a dialog (role, aria-modal), closes on Escape, takes focus, and gives
     focus back to whatever opened it when it goes. The hold timer and the
     preview zoom both use it, so they cannot drift apart. `close` is the
     caller's own teardown; call the returned function from it. */
  /* `leave`, when given, is how the layer goes away if the screen changes
     under it (see dismissAll); layers that belong to the NEW screen (the
     celebration over Home) give none. */
  function overlay(el, label, close, leave) {
    el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    if (label) el.setAttribute("aria-label", label);
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    var prevFocus = document.activeElement;
    function onKey(e) { if (e.key === "Escape") { e.preventDefault(); close(); } }
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(el);
    /* Focus goes to the layer itself, not its first button (Javier, 14 Sep
       2026): focusing "Close" drew the orange focus ring on it the first time
       a preview opened on the iPhone. The layer is still where focus is, so a
       screen reader reads it, Tab reaches its buttons and Escape closes it.
       focusVisible:false keeps the ring off where the browser supports it. */
    el.focus({ preventScroll: true, focusVisible: false });
    var off = leave ? onLeave(leave) : null;
    return function release() {
      if (off) off();
      document.removeEventListener("keydown", onKey, true);
      if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true, focusVisible: false });
    };
  }

  /* A movement preview, full width, over everything. The ONE implementation:
     the runner's thumbnails and the read-only session screen both open it, so
     the two cannot drift. Escape, the Close button or a tap anywhere closes it,
     and focus goes back to the thumbnail that opened it (UI.overlay). */
  /* With a YouTube id, a link to the full video sits under the preview
     (Javier, 15 Sep 2026: after seeing the loop big you may still want the
     whole exercise). It opens outside the app and does NOT close this view,
     so the preview is still there when you come back. */
  /* The motion system's moves (styles.css "motion"). enter(el, kind) plays
     one arrival: "forward" | "back" | "fade" | "rise"; "none" or nothing
     plays nothing. The class comes off as soon as it has played, so the next
     one can play and no transform stays behind (a transform would make any
     fixed child position against el). leave(el, done) sinks and fades el,
     then calls done, which removes it. bump(el) settles a value that just
     changed. Each has a timer fallback: a phone that drops animationend must
     never leave a screen half-faded or a layer stuck on top. */
  var ENTER = { forward: "m-forward", back: "m-back", fade: "m-fade", rise: "m-rise",
                stepForward: "m-step-forward", stepBack: "m-step-back" };
  function enter(el, kind) {
    var cls = ENTER[kind];
    if (!el || !cls) return;
    Object.keys(ENTER).forEach(function (k) { el.classList.remove(ENTER[k]); });
    void el.offsetWidth;                                  // restart, even the same kind
    el.classList.add(cls);
    var t = setTimeout(clear, 700);
    function clear(e) {
      if (e && e.target !== el) return;                   // a child's own animation
      clearTimeout(t); el.removeEventListener("animationend", clear); el.classList.remove(cls);
    }
    el.addEventListener("animationend", clear);
  }
  function leave(el, done) {
    if (!el) { if (done) done(); return; }
    var over = false, t = setTimeout(finish, 450);
    function finish(e) {
      if ((e && e.target !== el) || over) return;
      over = true; clearTimeout(t); el.removeEventListener("animationend", finish);
      if (done) done();
    }
    el.classList.add("m-leave");
    el.addEventListener("animationend", finish);
  }
  function bump(el) {
    if (!el) return;
    // A transform does nothing to an inline box, and most bumped things are
    // a <span> of text: give those a block for the length of the settle.
    var inline = getComputedStyle(el).display === "inline";
    el.classList.remove("m-bump", "m-bump-block"); void el.offsetWidth;
    el.classList.add("m-bump");
    if (inline) el.classList.add("m-bump-block");
    setTimeout(function () { el.classList.remove("m-bump", "m-bump-block"); }, 700);
  }

  /* A timer's bar: a straight line that empties as the time goes. Drawn as an
     SVG line with a dash as long as the line (TIMER_LEN), so a timer moves it
     the way it moved the old ring's arc: stroke-dashoffset = TIMER_LEN × the
     share of the time gone. */
  var TIMER_LEN = 100;
  function timerBar(arcId) {
    return '<svg class="timerface__bar" viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true">' +
      '<line class="track" x1="0" y1="1" x2="100" y2="1"/>' +
      '<line class="arc" id="' + arcId + '" x1="0" y1="1" x2="100" y2="1" stroke-dasharray="' + TIMER_LEN + '" stroke-dashoffset="0"/></svg>';
  }

  /* What a running clock SHOWS at its three moments — the eyes' half of the
     one cue rule (Countdown.cueFor in timer.js is the ears' half, and decides
     the seconds for both). Every timer calls this once a second: rest,
     hold, Tabata, cardio parts, spin ride parts (Javier, 30 Dec 2026: "all
     timers have the visual cues at the middle, 10 sec and 3-2-1").
       halfway      the timer settles once and says "Halfway" for three seconds
       10 sec left  the timer settles once; its bar stays thicker to the end
       3 · 2 · 1    the number settles on each second
     The two states are worked out from the time alone, never remembered, so
     "+30 sec", a pause or a clock picked up again can't leave one stuck on. */
  function timerCue(num, kind, total, l) {
    var face = num && num.closest(".timerface");
    if (!face) return;
    // The number's size follows what it shows: "45", "1:30" or "12:00".
    var chars = num.textContent.length;
    face.classList.toggle("is-clock", chars === 4);
    face.classList.toggle("is-long", chars > 4);
    var half = Math.round(total / 2), running = l > 0;
    var mark = face.querySelector(".timerface__mark");
    if (!mark) {
      mark = document.createElement("span");
      mark.className = "timerface__mark"; mark.setAttribute("aria-hidden", "true"); mark.textContent = "Halfway";
      face.appendChild(mark);
    }
    mark.classList.toggle("is-on", running && total >= 20 && l <= half && l > half - 3);
    face.classList.toggle("is-last10", running && total > 13 && l <= 10);
    var cue = running ? window.Countdown.cueFor(kind, total, l) : null;
    if (cue === "count") bump(num);
    else if (cue) bump(face);
  }

  function zoomImage(src, name, youtubeId) {
    var ov = document.createElement("div");
    ov.className = "zoom";
    ov.innerHTML = (src ? '<img src="' + esc(src) + '" alt="">' : "") +
      '<div class="zoom__name">' + esc(name || "") + "</div>" +
      (youtubeId ? '<a class="textlink zoom__yt" href="https://www.youtube.com/watch?v=' + encodeURIComponent(youtubeId) +
        '" target="_blank" rel="noopener">' + ICONS.external + "Full video on YouTube</a>" : "") +
      '<button class="btn btn--ghost zoom__close" type="button">Close</button>' +
      '<div class="faint" style="font-size:13px">Or tap anywhere</div>';
    var release, closing = false;
    function close() { if (closing) return; closing = true; release(); leave(ov, function () { ov.remove(); }); }
    ov.addEventListener("click", function (e) { if (!e.target.closest(".zoom__yt")) close(); });
    release = overlay(ov, name || "Preview", close, close);
    enter(ov, "rise");
  }

  var toastEl = null, toastTimer = null;
  function toast(msg, ms) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "toast"; toastEl.setAttribute("role", "status");
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("in");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("in"); }, ms || 3200);
  }

  /* Swipe sideways between pages (Javier, 14 Sep 2026 — the week screen):
     left = next, right = previous, the same way a session's swipe moves on.
     Only a clearly horizontal drag counts, so scrolling is untouched (the
     element is touch-action: pan-y). The page follows the finger; short of the
     threshold, or with no page that way, it settles back (with resistance).
     A drag never also taps the card it started on.
       opts: { prev, next }  — functions, or null where there is no page */
  /* The page moves like a page (Javier, 14 Sep 2026: "the whole page moving
     at the edge and disappearing"): it follows the finger, fading as it nears
     the edge; past the threshold it slides right off that side and the next
     page slides in from the other (the caller adds .is-in-next / .is-in-prev
     on the new page); short of it, it springs back. Returns { go(dir) } so a
     tap on an arrow plays the same slide. The page never scrolls sideways
     meanwhile: html and body clip their overflow-x (styles.css). */
  /* An inert copy of screen markup, for anything shown "beside" or "under"
     the live screen while swiping (the neighbouring week):
     no ids, no data-* hooks, no for= / aria-controls, so nothing in it can be
     found by the live code, clicked, focused or read when a round is logged.
     Returns a DocumentFragment. */
  function inertCopy(html) {
    var tpl = document.createElement("template");
    tpl.innerHTML = html;
    Array.prototype.slice.call(tpl.content.querySelectorAll("*")).forEach(function (node) {
      Array.prototype.slice.call(node.attributes).forEach(function (a) {
        if (a.name === "id" || a.name === "for" || a.name === "aria-controls" || a.name.indexOf("data-") === 0) node.removeAttribute(a.name);
      });
    });
    return tpl.content;
  }

  function swipePages(el, opts) {
    var THRESHOLD = 80;                  // px
    /* A tap is not a swipe until the finger has really travelled (Javier,
       24 Oct 2026: "sometimes I need to tap twice"). Fingers drift a few
       pixels on any tap; at the old 8px a slightly sideways tap on Start or a
       day card turned into a tiny swipe and its click was thrown away. 12px
       before a direction is decided, and a click is only cancelled once the
       page itself has moved SLOP px — the same distance iOS allows a tap. */
    var SLOP = 16;                       // px
    var OUT_MS = 180;                    // = --dur-leave, .week-swipe.is-leaving
    var GAP = 16;                        // px between the page and its neighbour
    var x0 = 0, y0 = 0, dx = 0, active = false, horizontal = null;
    var sides = {};                      // dir → the neighbouring page (or null: none to show)
    function reduced() { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }

    /* The neighbouring page, beside this one (opts.peek(dir) → its markup),
       Javier 14 Sep 2026: "the following or previous weeks appear on the sides
       while the swipe is active". It is a child of the page, so it moves with
       the drag; it lands exactly where the real page then renders. */
    function side(dir) {
      if (sides[dir] !== undefined) return sides[dir];
      var html = opts.peek && (dir > 0 ? opts.next : opts.prev) && !reduced() ? opts.peek(dir) : null;
      if (!html) { sides[dir] = null; return null; }
      var pane = document.createElement("div");
      pane.className = "swipe-side";
      pane.setAttribute("aria-hidden", "true");
      pane.inert = true;
      pane.style.left = dir > 0 ? "calc(100% + " + GAP + "px)" : "calc(-100% - " + GAP + "px)";
      pane.appendChild(inertCopy(html));
      el.appendChild(pane);
      sides[dir] = pane;
      return pane;
    }
    function dropSides() {
      Object.keys(sides).forEach(function (k) { if (sides[k]) sides[k].remove(); });
      sides = {};
    }
    function settle() {
      el.classList.remove("is-swiping");
      el.classList.add("is-settling");
      el.style.transform = ""; el.style.opacity = "";
      setTimeout(function () { el.classList.remove("is-settling"); dropSides(); }, 200);
    }
    // dir 1 = next (the page leaves to the left), -1 = previous.
    function leave(dir) {
      var go = dir > 0 ? opts.next : opts.prev;
      if (!go) { settle(); return; }
      var pane = side(dir);
      void el.offsetWidth;                                      // an arrow tap starts the slide from rest
      el.classList.remove("is-swiping");
      el.classList.add("is-leaving");
      if (pane) {
        // Carousel: the neighbour slides exactly into the page's place.
        el.style.transform = "translateX(calc(" + (dir > 0 ? "-100% - " : "100% + ") + GAP + "px))";
      } else {
        el.style.transform = "translateX(" + (dir > 0 ? -100 : 100) + "%)";
        el.style.opacity = "0";
      }
      setTimeout(function () {
        go(dir, !!pane);
      }, reduced() ? 0 : OUT_MS);
    }
    el.addEventListener("touchstart", function (e) {
      horizontal = null; dx = 0;
      if (e.touches.length !== 1 || e.target.closest("input, textarea, select")) { active = false; return; }
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; active = true;
    }, { passive: true });
    el.addEventListener("touchmove", function (e) {
      if (!active) return;
      var mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
      if (horizontal === null && (Math.abs(mx) > 12 || Math.abs(my) > 12)) horizontal = Math.abs(mx) > Math.abs(my) * 1.3;
      if (!horizontal) return;
      /* Once a drag is sideways it never also scrolls the page (Javier,
         14 Sep 2026: the side scroll bar flashed while swiping weeks — the
         finger is never perfectly level, so the page moved a few pixels up
         or down). Needs a non-passive listener; vertical drags scroll as ever. */
      if (e.cancelable) e.preventDefault();
      var dir = mx < 0 ? 1 : -1, can = dir > 0 ? opts.next : opts.prev;
      dx = can ? mx : mx / 4;                                   // resistance where there's nowhere to go
      var pane = can ? side(dir) : null;
      el.classList.add("is-swiping");
      el.style.transform = "translateX(" + dx + "px)";
      // With a neighbour beside it the page doesn't fade — it's a carousel.
      el.style.opacity = pane || !can ? "" : String(1 - Math.min(Math.abs(dx) / (el.offsetWidth || 1), 1) * 0.6);
    }, { passive: false });
    el.addEventListener("touchend", function () {
      if (!active) return;
      active = false;
      if (!horizontal) return;
      if (Math.abs(dx) >= THRESHOLD) leave(dx < 0 ? 1 : -1); else settle();
    });
    el.addEventListener("touchcancel", function () { active = false; if (horizontal) settle(); });
    el.addEventListener("click", function (e) {
      if (horizontal && Math.abs(dx) >= SLOP) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    return { go: leave };
  }

  return { esc: esc, confirm: confirm, dismissAll: dismissAll, info: info, toast: toast, announce: announce, overlay: overlay, zoomImage: zoomImage, enter: enter, leave: leave, bump: bump,
           swipePages: swipePages, timerCue: timerCue, timerBar: timerBar, TIMER_LEN: TIMER_LEN };
})();
