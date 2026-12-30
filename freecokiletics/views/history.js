/* Cokiletics — History: every workout, newest first. */
(function () {
  "use strict";
  var A = window.App, S = A.S, V = A.views, esc = A.esc, app = A.app, topbar = A.topbar;

  /* One workout: what it was, then when and how long (Javier, 29 Dec 2026:
     a ride read "45 min · 0 sets" and nothing said which block or what kind).
     Everything here is done unless it says otherwise, so only the exception
     carries a badge. */
  function row(w) {
    var s = A.sessionByKey(w.session_key);
    var what = [A.sessionKind(s), A.sessionScore(s, w.score)].filter(Boolean).join(" · ");
    var when = [A.dayDate(w.started_at),
                (w.finished_at || w.done_share != null) && w.duration_seconds ? A.minutes(w.duration_seconds) : "",
                w.logged_manually ? "logged by hand" : ""].filter(Boolean).join(" · ");
    return '<a class="card card--tap" href="#/h/' + esc(w.id) + '"><div class="row"><div class="grow"><h3 class="hist__title">' + esc(A.sessionTitle(w.session_key)) + "</h3>" +
      (what ? '<p class="hist__what">' + esc(what) + "</p>" : "") +
      '<p class="dim">' + esc(when) + "</p></div>" +
      (w.finished_at ? '<span class="badge badge--good">' + A.DONE + "</span>"
        : '<span class="badge">' + A.statusText(w) + "</span>") + "</div></a>";
  }
  /* Newest first, under the calendar week each was done in. */
  function groups(rows, gap) {
    var out = "", cur = null;
    rows.forEach(function (w) {
      var wk = A.isoDate(A.mondayOf(new Date(w.started_at)));
      if (wk !== cur) {
        out += (cur ? "</div></section>" : "") + '<section><h2 class="eyebrow hist__head">' + esc(A.weekLabel(wk)) + '</h2><div class="list">';
        cur = wk;
      }
      out += row(w);
    });
    return '<div class="hist' + (gap ? " hist--gap" : "") + '">' + out + "</div></section></div>";
  }

  V.renderHistory = async function renderHistory() {
    var t = A.ticket();
    app.innerHTML = topbar("History", "#/") + '<p class="dim">Loading…</p>';
    var rows;
    try { rows = await Store.history(S.me.id, 120); }
    catch (e) {
      if (A.stale(t)) return;
      app.innerHTML = topbar("History", "#/") + A.loadError(e);
      A.bindRetry(renderHistory);
      return;
    }
    if (A.stale(t)) return;
    // Opened and left without logging anything: noise from before sessions
    // were only saved on the first logged round. Offered for one-tap removal.
    var empty = rows.filter(function (w) { return !w.finished_at && !w.set_count && w.done_share == null; });      // stopped early (a ride has no sets) is not empty
    var real = rows.filter(function (w) { return empty.indexOf(w) === -1; });
    app.innerHTML = topbar("History", "#/") + A.savedNotice(Store.savedAt(rows)) +
      (empty.length
        ? '<div class="card stack"><p><b>' + empty.length + " empty session" + (empty.length > 1 ? "s" : "") + "</b> — opened but nothing logged.</p>" +
          '<button class="btn btn--ghost btn--block" id="clr">Remove ' + (empty.length > 1 ? "them" : "it") + "</button></div>"
        : "") +
      (real.length ? groups(real, !!empty.length) : (empty.length ? "" : '<p class="dim">Nothing logged yet.</p>'));

    A.bindRetry(renderHistory);                    // the saved-copy notice's Retry, when there is one
    var clr = document.getElementById("clr");
    if (clr) clr.addEventListener("click", function () {
      UI.confirm({ title: "Remove " + empty.length + " empty session" + (empty.length > 1 ? "s" : "") + "?",
                   body: "They have nothing logged in them. Finished and partial workouts are not touched.",
                   confirm: "Remove", danger: true })
        .then(async function (ok) {
          if (!ok) return;
          clr.disabled = true;
          for (var i = 0; i < empty.length; i++) await A.deleteWorkout(empty[i].id);
          UI.toast("Removed " + empty.length);
          renderHistory();
        });
    });
  };
})();
