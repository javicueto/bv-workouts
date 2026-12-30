/* Cokiletics — Home: one plan week with its two day cards. */
(function () {
  "use strict";
  var A = window.App, S = A.S, V = A.views, esc = A.esc, app = A.app, topbar = A.topbar;

  /* How far back "still open" looks: the catch-up window (core.js). A notice
     that never clears is a notice nobody reads, and three weeks means the
     list empties itself — there is nothing to dismiss. */
  var BACKLOG_WEEKS = A.CATCH_UP_WEEKS;

  // Anything saved or deleted makes the last "what is done" answer old: forget
  // it, so Home never paints a deleted workout as done or a finished one as open.
  Store.onQueue(function () { S.doneSeen = null; });

  /* Chevron icons with a word under them (Javier, 13 Sep 2026: a typed "‹"
     read as an underlined character, not a control). The word is short —
     the week is named in the middle — and a screen reader hears the full
     "Previous week" / "Next week" from aria-label. */
  function weekBtn(target, dir) {
    if (!target) return "<span></span>";
    return '<a class="week-nav__btn" href="#/week/' + target.start + '" data-dir="' + dir + '" aria-label="' + (dir < 0 ? "Previous" : "Next") + ' week">' +
      '<span class="iconbtn iconbtn--line week-nav__icon">' + (dir < 0 ? ICONS.chevronLeft : ICONS.chevronRight) + "</span>" +
      '<span class="week-nav__word" aria-hidden="true">' + (dir < 0 ? "Previous" : "Next") + "</span></a>";
  }

  /* One week's content — everything inside .week-swipe — as markup with no
     side effects. The live render and the neighbouring weeks shown beside it
     while swiping (Javier, 14 Sep 2026: "the following or previous weeks
     appear on the sides while the swipe is active") both build from it, so
     the week that slides in is exactly the one that lands. */
  function weekHTML(ix, byWeek, doneErr, nowWf, checking) {
    var W = S.WEEKS, w = W[ix];
    var done = byWeek[w.start] || {};

    /* Sessions from earlier weeks with no finished workout. Only while
       looking at the CURRENT week: on a past or future week the same list
       would be about somewhere else entirely. Each one links to its own
       week, so doing it now completes THAT week rather than padding this
       one — which is the point of catching up. */
    var open = [];
    if (ix === nowWf.index && nowWf.status === "now" && !doneErr && !checking) {
      for (var pi = Math.max(0, ix - BACKLOG_WEEKS); pi < ix; pi++) {
        var pw = W[pi], pdone = byWeek[pw.start] || {};
        A.sessionsFor(pw.block).forEach(function (ps) {
          if (!pdone[ps.key]) open.push({ week: pw, session: ps, index: pi });
        });
      }
    }
    var sessions = A.sessionsFor(w.block);
    var prevW = W[ix - 1], nextW = W[ix + 1];
    // "Next" and "last" only mean something while a plan week is running:
    // before the plan starts or after it ends, index ± 1 named the wrong week.
    var running = nowWf.status === "now";
    var label = running && ix === nowWf.index ? "This week"
      : running && ix === nowWf.index + 1 ? "Next week"
      : running && ix === nowWf.index - 1 ? "Last week"
      : (nowWf.status === "upcoming" && ix === 0 ? "Starts " + A.fmt(w.start) : "Week of " + A.fmtRange(w.start));
    var wq = "?w=" + encodeURIComponent(w.start);        // carried into run / log links

    /* Under the week's own two days, never above them (Javier, 29 Dec 2026):
       this week comes first, what is still open from before follows. */
    var backlog = "";
    if (open.length) {
      var shown = open.slice(0, 4);
      backlog = '<div class="card backlog"><div class="eyebrow">Still open</div>' +
        '<ul class="backlog__list">' + shown.map(function (o) {
          var when = o.index === nowWf.index - 1 ? "last week" : A.fmtRange(o.week.start);
          return '<li><a href="#/week/' + o.week.start + '">' +
            "<b>" + esc(o.session.title) + "</b>" +
            '<span class="faint">' + esc(when) + " ›</span></a></li>";
        }).join("") + "</ul>" +
        (open.length > shown.length
          ? '<p class="faint backlog__more">and ' + (open.length - shown.length) + " more</p>"
          : "") +
        "</div>";
    }

    var html = '<div class="week-nav">' +
        weekBtn(prevW, -1) +
        '<div class="week-nav__label"><b>' + esc(label) + "</b><span>" + A.fmtRange(w.start) + "</span></div>" +
        weekBtn(nextW, 1) +
      "</div>" +
      (ix !== nowWf.index && nowWf.week ? '<a class="textlink textlink--inline week-nav__today" href="#/">Back to this week</a>' : "") +
      (doneErr ? '<div class="notice" role="status"><span>' + (navigator.onLine ? "Couldn’t check what’s done this week." : "Offline — done sessions can’t be checked.") +
                 '</span><button class="btn btn--quiet btn--sm" type="button" id="retry">Retry</button></div>' : "") +
      // First paint, nothing known yet: say so rather than show every day as not done.
      (checking ? '<p class="faint week-checking" role="status">Checking what’s done…</p>' : "") +
      // Offline with a saved copy: the done cards are real, and dated.
      (doneErr ? "" : A.savedNotice(Store.savedAt(byWeek), "done sessions as of")) +
      '<div class="stack">' +
      '<div class="eyebrow">' + esc(w.phase) + " · week " + w.week_of_block + " of " + w.weeks_in_block + "</div>" +
      "<h1>Block " + w.block + "</h1>" +
      '<div class="list" style="margin-top:var(--space-4)">' +
      sessions.map(function (s, sx) {
        var d = done[s.key];
        // The card opens the session — its record when done, the read-only
        // view when not. Starting is ONLY the Start button, bottom right, the
        // one call to action (Javier, 17 Oct 2026): a stray tap on the card
        // must never start a session. "Mark as done" (a workout done without
        // the phone) is the quiet link beside it.
        return '<div class="card day-card' + (d ? " card--done" : "") + '">' +
          '<a class="day-card__main" href="' + (d ? "#/h/" + esc(d.id) : "#/view/" + esc(s.key) + wq) + '">' +
          '<div class="row"><div class="grow"><div class="eyebrow">Day ' + (sx + 1) + "</div>" +
          '<h2>' + esc(s.title) + "</h2>" +
          // Done once: date on one line, times on the next (Javier, 12 Sep 2026).
          (d && d.times === 1
            ? '<p class="dim day-card__when"><span>' + esc(A.dayDate(d.started_at)) + "</span>" +
              "<span>" + esc(A.hhmm(d.started_at)) + "–" + esc(A.hhmm(d.finished_at)) + "</span></p></div>"
            : '<p class="dim">' + (d
                ? "Done " + d.times + " times this week"
                : s.blocks.length + " blocks · " + s.blocks.map(function (b) { return b.letter; }).join(" ")) + "</p></div>") +
          (d ? '<span class="badge badge--good">' + A.DONE + (d.times > 1 ? " ×" + d.times : "") + "</span>" : "") + "</div>" +
          // What you are about to do, so the card answers "what is today?"
          // without having to open anything.
          (d ? "" : '<ul class="day-card__blocks">' + s.blocks.map(function (b) {
            return "<li><span class=\"letter\">" + esc(b.letter) + "</span>" +
              '<span class="grow">' + A.cueHTML(b.name) + "</span>" +
              '<span class="faint">' + esc(A.blockCount(b)) + "</span></li>";
          }).join("") + "</ul>") +
          "</a>" +
          // Done more than once: every run gets its own line, so the extra
          // session is visible and openable, not just counted in the badge.
          (d && d.times > 1
            ? '<ul class="day-card__runs">' + d.runs.map(function (r) {
                return '<li><a href="#/h/' + esc(r.id) + '">' +
                  "<span>" + esc(A.dayDate(r.started_at)) + "</span>" +
                  '<span class="faint">' + esc(A.hhmm(r.started_at)) +
                    (r.finished_at ? "–" + esc(A.hhmm(r.finished_at)) : "") + "</span>" +
                  "</a></li>";
              }).join("") + "</ul>"
            : "") +
          '<div class="day-card__acts">' +
            // Done: the card itself opens the workout with its record, so the
            // only other thing to offer is doing it again (13 Sep 2026) — in
            // the same bottom-right place as Start, as a secondary button.
            (d
              ? '<a class="btn btn--ghost" href="#/run/' + esc(s.key) + wq + '">Do it again</a>'
              : '<a class="textlink day-card__link" href="#/log/' + esc(s.key) + wq + '">Mark as done</a>' +
                '<a class="btn btn--primary" href="#/run/' + esc(s.key) + wq + '">Start</a>') +
          "</div>" +
          "</div>";
      }).join("") + "</div>" + extrasHTML(done, sessions) + "</div>" + backlog;
    return html;
  }

  /* Everything done this week that is not one of its two days, one line each
     under them, opening that workout: cardio days (Javier, 18 Oct 2026: "yes,
     as an extra line") and plan sessions from another block (28 Dec 2026: a
     1.1 done while on block 6 was filed and shown nowhere). They never fill
     Day 1 / Day 2 and never appear in "Still open" — those read the week's
     own session keys only. */
  function extrasHTML(done, sessions) {
    var runs = [], own = {};
    sessions.forEach(function (s) { own[s.key] = true; });
    Object.keys(done).forEach(function (k) {
      if (own[k]) return;
      var s = A.sessionByKey(k);
      done[k].runs.forEach(function (r) { runs.push({ s: s, key: k, r: r }); });
    });
    if (!runs.length) return "";
    runs.sort(function (a, b) { return a.r.started_at < b.r.started_at ? -1 : 1; });
    return '<ul class="extras">' + runs.map(function (x) {
      return '<li><a class="extras__row" href="#/h/' + esc(x.r.id) + '">' +
        '<span class="extras__tag">Extra</span>' +
        // Title and date only: with the format beside them the line broke
        // mid-phrase ("AMRAP / 30 min"). The format is one tap away.
        '<span class="grow extras__what"><b>' + esc(A.sessionTitle(x.key)) + "</b>" +
          '<span class="faint">' + esc(A.dayDate(x.r.started_at)) + "</span></span>" +
        '<span class="badge badge--good">' + A.DONE + "</span></a></li>";
    }).join("") + "</ul>";
  }

  /* Home shows one plan week — this week by default, or any other picked with
     the arrows (to do next week's sessions early, or look back). Whatever is
     started or logged from a week's card is filed under THAT week, so doing
     next week's workout early shows as done on next week, not this one. */
  V.renderHome = async function renderHome(weekStart) {
    var t = A.ticket();
    var W = S.WEEKS;
    var nowWf = A.weekFor(A.today());
    var wf = nowWf;
    if (weekStart) {
      var ix = W.findIndex(function (x) { return x.start === weekStart; });
      if (ix !== -1) wf = { week: W[ix], index: ix, status: ix === nowWf.index ? "now" : (ix < nowWf.index ? "past" : "later") };
    }
    var pendingRun = Runner.pending();
    var html = topbar(null, null, true);

    if (pendingRun) {
      html += '<div class="card card--tap resume-card" id="resume"><div class="eyebrow">In progress</div>' +
        // The day too, when it was not today: "Started 21:01" alone read as today's.
        '<h2>' + esc(pendingRun.title) + '</h2><p class="dim">Started ' +
          (A.isoDate(new Date(pendingRun.startedAt)) === A.isoDate(A.today()) ? "" : A.dayDate(pendingRun.startedAt) + " at ") + A.hhmm(pendingRun.startedAt) +
        " · " + esc(Runner.place(pendingRun)) + "</p>" +
        '<div class="row" style="margin-top:var(--space-4)"><button class="btn btn--primary grow" id="resume-go">Resume</button>' +
        '<button class="btn btn--ghost" id="resume-drop">Discard</button></div></div>';
    }

    var prevW = null, nextW = null, byWeek = {}, doneErr = null;
    var after = wf.status === "after", fromIx = 0, painted = null;
    if (after) {
      html += '<div class="stack"><div class="eyebrow">Plan finished</div><h1>' + esc(S.PLAN.name || "Your plan") + " is done</h1>" +
        '<p class="dim">It ran to ' + A.fmt(A.isoDate(A.planEnd())) + ". Set the next one when you know what it looks like.</p>" +
        '<a class="btn btn--primary btn--big btn--block" href="#/plan/edit">Set up the next plan</a></div>';
    } else {
      /* One query covers the weeks behind (the backlog) and every week after
         (see Store.doneByWeek) — starting one week further back, so the
         previous week shown beside this one while swiping has its own
         backlog too. */
      fromIx = Math.max(0, wf.index - 1 - BACKLOG_WEEKS);
      prevW = W[wf.index - 1]; nextW = W[wf.index + 1];
    }

    /* Paint, and wire what was painted. Called once with what is already
       known and again when the server has answered — but only if the answer
       changes something, so a correct first paint is not drawn twice. */
    function paint(checking) {
      // Everything about the week swipes sideways to the next or previous one.
      // The install card is last: an offer, never ahead of the week (Javier, 29 Dec 2026).
      var out = html + (after ? "" : '<div class="week-swipe" id="week-swipe">' + weekHTML(wf.index, byWeek, doneErr, nowWf, checking) + "</div>") + A.installCard();
      if (out === painted) return;
      painted = out;
      app.innerHTML = out;
      A.syncBadge();
      A.socialDot();                 // after drawing, never blocking it (views/social.js)
      A.bindInstall();
      A.bindRetry(function () { renderHome(weekStart); });
      /* Swipe left / right = the › / ‹ arrows (Javier, 14 Sep 2026). While the
         swipe is active the neighbouring week sits beside this one and slides in
         with it; it lands where it already is, so nothing animates on arrival
         ("seamless"). Without a neighbour to show, the week slides in from the
         side it came from instead. S.weekSwipe carries which across the
         re-render and is cleared at once. */
      var swipeEl = document.getElementById("week-swipe");
      if (swipeEl) {
        if (S.weekSwipe === "seamless") {
          S.weekSwipe = 0;
        } else if (S.weekSwipe) {
          swipeEl.classList.add(S.weekSwipe > 0 ? "is-in-next" : "is-in-prev");
          S.weekSwipe = 0;
          // Landed: on animationend, or after the animation's length when there
          // is none to end (reduced motion) — whichever comes first.
          var landed = function () {
            swipeEl.classList.remove("is-in-next", "is-in-prev");   // or its end state blocks the next slide
          };
          swipeEl.addEventListener("animationend", landed, { once: true });
          setTimeout(landed, 400);
        }
        var toWeek = function (target) {
          return target ? function (dir, seamless) {
            S.weekSwipe = seamless ? "seamless" : dir;
            location.hash = "#/week/" + target.start;
          } : null;
        };
        var pager = UI.swipePages(swipeEl, {
          prev: toWeek(prevW), next: toWeek(nextW),
          peek: function (dir) {
            var nx = wf.index + dir;
            return S.WEEKS[nx] ? weekHTML(nx, byWeek, doneErr, nowWf) : null;
          }
        });
        // A tap on ‹ / › plays the same slide as the swipe.
        swipeEl.querySelectorAll(".week-nav__btn[data-dir]").forEach(function (a) {
          a.addEventListener("click", function (e) { e.preventDefault(); pager.go(+a.getAttribute("data-dir")); });
        });
      }
      document.getElementById("out").addEventListener("click", V.signOutFlow);
      document.getElementById("cp").addEventListener("click", function () { V.renderSetPassword(null, { cancel: true }); });
      if (pendingRun) {
        document.getElementById("resume-go").addEventListener("click", function () { location.hash = "#/run/" + pendingRun.key + "?resume=1"; });
        document.getElementById("resume-drop").addEventListener("click", function () {
          UI.confirm({ title: "Discard this workout?", body: "Anything you logged in it is deleted too.",
                       confirm: "Discard", cancel: "Keep it", danger: true })
            .then(function (ok) { if (ok) { Runner.abandon(); A.route(); } });
        });
      }
    }

    /* The week is usable without knowing what is done — offline in the gym is
       exactly when it must be — so it is on screen AT ONCE (Javier, 28 Dec
       2026: Home stayed blank for up to 8 seconds on one bar of signal), with
       the last answer this screen got if there is one. Without one the cards
       say they are still being checked. Then the real answer repaints. */
    if (after) { paint(false); return; }
    // The last answer is good for this screen when it reaches back far enough
    // for what is SHOWN: the week itself, plus the backlog on the current week.
    var needIx = wf.index === nowWf.index ? Math.max(0, wf.index - BACKLOG_WEEKS) : wf.index;
    var seen = S.doneSeen && S.doneSeen.user === S.me.id && S.doneSeen.from <= W[needIx].start ? S.doneSeen : null;
    if (seen) byWeek = seen.byWeek;
    paint(!seen);
    try { byWeek = await Store.doneByWeek(S.me.id, W[fromIx].start); S.doneSeen = { user: S.me.id, from: W[fromIx].start, byWeek: byWeek }; }
    catch (e) { doneErr = e; if (!seen) byWeek = {}; }
    if (A.stale(t)) return;
    paint(false);
  };
})();
