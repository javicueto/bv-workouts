#!/usr/bin/env node
/* Tests for freecokiletics/points.js — the rules as agreed with Javier on
 * 18 Sep 2026. Run: node scripts/test_points.js */
"use strict";
var P = require("../freecokiletics/points.js");
var failures = 0;
function check(name, cond) { console.log((cond ? "  ok   " : "  FAIL ") + name); if (!cond) failures++; }
var n = 0;
function w(session, week, finished, dur, extra) {
  return Object.assign({ id: "w" + (++n), session_key: session, week_start: week, finished_at: finished,
                         duration_seconds: dur, logged_manually: false }, extra || {});
}

console.log("1. a workout is 100, and the start is Tomás Pina");
var r = P.compute([w("1.1", "2026-09-14", "2026-09-14T09:00:00Z", 3600)], [], "2026-09-18");
check("100 points", r.total === 100);
check("Tomás Pina", r.tier.name === "Tomás Pina" && r.tier.next.name === "Dani Parejo");
check("an unfinished workout is not counted",
  P.compute([w("1.1", "2026-09-14", null, 0)], [], "2026-09-18").total === 0);

console.log("2. faster than last time on the same session: +25");
var a = w("1.1", "2026-09-07", "2026-09-07T09:00:00Z", 3600), b = w("1.1", "2026-09-14", "2026-09-14T09:00:00Z", 3300);
r = P.compute([a, b], [], "2026-09-18");
check("the faster one earns 125", r.byWorkout[b.id].points === 125);
check("an event says by how much", r.events.some(function (e) { return e.kind === "faster" && e.detail.was === 3600 && e.detail.now === 3300; }));
var c = w("1.1", "2026-09-21", "2026-09-21T09:00:00Z", 3500);
r = P.compute([a, b, c], [], "2026-09-22");
check("slower than the last time: no bonus", r.byWorkout[c.id].points === 100);
var m = w("1.1", "2026-09-21", "2026-09-21T09:00:00Z", 60, { logged_manually: true });
r = P.compute([a, m], [], "2026-09-22");
check("logged by hand never counts as faster", r.byWorkout[m.id].points === 100);
var other = w("1.2", "2026-09-14", "2026-09-14T09:00:00Z", 60);
r = P.compute([a, other], [], "2026-09-18");
check("a different session is not compared", !r.events.some(function (e) { return e.kind === "faster"; }));

console.log("3. heavier than ever: +10 per movement; the first weight only sets the mark");
var x = w("1.1", "2026-09-07", "2026-09-07T09:00:00Z", 0), y = w("1.2", "2026-09-07", "2026-09-10T09:00:00Z", 0);   // same week: +50 too
var bests = [{ workout_id: x.id, exercise_id: "bench", weight: 40 }, { workout_id: x.id, exercise_id: "squat", weight: 60 },
             { workout_id: y.id, exercise_id: "bench", weight: 42.5 }, { workout_id: y.id, exercise_id: "squat", weight: 60 },
             { workout_id: y.id, exercise_id: "row", weight: 30 }];
r = P.compute([x, y], bests, "2026-09-12");
check("first workout: no bests", r.byWorkout[x.id].points === 100);
check("second: only the bench beats its mark (+10)", r.byWorkout[y.id].points === 100 + 10 + 50);
var ev = r.events.filter(function (e) { return e.kind === "best"; })[0];
check("the event names it with before and after", ev && ev.detail.bests.length === 1 && ev.detail.bests[0].weight === 42.5 && ev.detail.bests[0].was === 40);

console.log("4. full weeks and streaks: +50, +10 more per week of streak");
n = 0;
var weeks = ["2026-08-31", "2026-09-07", "2026-09-14"], list = [];
weeks.forEach(function (wk, i) {
  list.push(w("1.1", wk, wk + "T08:00:00Z", 0));
  list.push(w("1.2", wk, wk + "T18:00:00Z", 0));
});
r = P.compute(list, [], "2026-09-18");
var wkPts = r.events.filter(function (e) { return e.kind === "week"; }).map(function (e) { return e.pts + "@" + e.detail.streak; });
check("50, 60, 70 for a 3-week streak", wkPts.join() === "50@1,60@2,70@3");
check("streak alive this week: 3", r.streak === 3 && r.longest === 3 && r.fullWeeks === 3);
check("two weeks with nothing after the last full one: streak 0", P.compute(list, [], "2026-09-28").streak === 0);
var twice = [w("1.1", "2026-09-14", "2026-09-14T08:00:00Z", 0), w("1.1", "2026-09-14", "2026-09-16T08:00:00Z", 0)];
check("the same session twice does not complete a week", !P.compute(twice, [], "2026-09-18").events.some(function (e) { return e.kind === "week"; }));
var gap = [w("1.1", "2026-08-31", "2026-08-31T08:00:00Z", 0), w("1.2", "2026-08-31", "2026-08-31T18:00:00Z", 0),
           w("1.1", "2026-09-14", "2026-09-14T08:00:00Z", 0), w("1.2", "2026-09-14", "2026-09-14T18:00:00Z", 0)];
check("a missed week starts the streak again at 50", P.compute(gap, [], "2026-09-18").events.filter(function (e) { return e.kind === "week"; }).map(function (e) { return e.pts; }).join() === "50,50");

console.log("5. milestones and status");
n = 0;
var ten = [];
for (var i = 0; i < 10; i++) ten.push(w("1.1", null, "2026-09-" + String(i + 1).padStart(2, "0") + "T09:00:00Z", 0));
r = P.compute(ten, [], "2026-09-18");
check("the tenth workout earns +100", r.byWorkout[ten[9].id].points === 200 && r.total === 1100);
check("crossing 500 is an event: level 2, Dani Parejo", r.events.some(function (e) { return e.kind === "status" && e.detail.name === "Dani Parejo" && e.detail.level === 2; }));
check("Messi is level 10", P.tierFor(16000).level === 10 && P.tierFor(0).level === 1);
check("1100 is still Dani Parejo, next Iago Aspas at 1200", r.tier.name === "Dani Parejo" && r.tier.next.min === 1200);
check("12,500 is Lamine Yamal", P.tierFor(12500).name === "Lamine Yamal");
check("16,000 is Messi, and there is nothing above", P.tierFor(16000).name === "Lionel Messi" && P.tierFor(99999).next === null);
check("ten players", P.LADDER.length === 10 && P.LADDER[0].name === "Tomás Pina");
check("level 4 is Buffon (Javier, 18 Sep 2026)", P.tierFor(2200).name === "Gianluigi Buffon" && P.tierFor(2200).level === 4);
check("every level has its own icon; Messi's is the crown",
  P.LADDER.every(function (l) { return l.icon; }) && new Set(P.LADDER.map(function (l) { return l.icon; })).size === 10 && P.tierFor(16000).icon === "crown");

console.log("6. a cardio day (Javier, 18 Oct 2026): like a workout, but never a full week and never faster");
n = 0;
var c1 = w("1.1", "2026-10-12", "2026-10-12T09:00:00Z", 3600);
var cd = w("cardio-puyol", "2026-10-12", "2026-10-14T09:00:00Z", 3000, { kind: "cardio" });
r = P.compute([c1, cd], [], "2026-10-15");
check("100 points for the cardio day", r.byWorkout[cd.id].points === 100);
check("plan session + cardio day is not a full week", !r.events.some(function (e) { return e.kind === "week"; }));
var c2 = w("1.2", "2026-10-12", "2026-10-15T09:00:00Z", 3600);
r = P.compute([c1, cd, c2], [], "2026-10-16");
check("the second PLAN session still completes the week", r.byWorkout[c2.id].parts.some(function (x) { return x.kind === "week"; }));
var cdA = w("cardio-puyol", "2026-10-05", "2026-10-05T09:00:00Z", 3200, { kind: "cardio" });
var cdB = w("cardio-puyol", "2026-10-12", "2026-10-12T09:00:00Z", 3000, { kind: "cardio" });
check("a quicker cardio day is not \u201cfaster\u201d", !P.compute([cdA, cdB], [], "2026-10-15").events.some(function (e) { return e.kind === "faster"; }));
check("it counts toward the milestones", P.compute([cdA], [], "2026-10-15").workouts === 1);
var cbest = [{ workout_id: cdA.id, exercise_id: "c-kb-swing", weight: 16 }, { workout_id: cdB.id, exercise_id: "c-kb-swing", weight: 20 }];
check("heavier than ever counts on a cardio day", P.compute([cdA, cdB], cbest, "2026-10-15").byWorkout[cdB.id].points === 110);

console.log("7. weeks made up out of order, and sessions from another block (28 Dec 2026)");
// Three weeks in a row, the middle one completed LAST (a "Still open" session made up later).
var o = [w("1.1", "2026-09-14", "2026-09-14T09:00:00Z", 3600), w("1.2", "2026-09-14", "2026-09-16T09:00:00Z", 3600),
         w("1.1", "2026-09-21", "2026-09-21T09:00:00Z", 3600),
         w("2.1", "2026-09-28", "2026-09-28T09:00:00Z", 3600), w("2.2", "2026-09-28", "2026-09-30T09:00:00Z", 3600),
         w("1.2", "2026-09-21", "2026-10-01T09:00:00Z", 3600)];
r = P.compute(o, [], "2026-10-02");
check("three full weeks", r.fullWeeks === 3);
check("the streak is 3 even though the middle week was finished last", r.streak === 3 && r.longest === 3);
check("the week made up later counts its own run of 2", r.byWorkout[o[5].id].parts.some(function (x) { return x.kind === "week" && x.detail.streak === 2; }));
// 1.1 done as an extra in a block-6 week: with 6.1 it is NOT a full week.
var x1 = w("6.1", "2026-12-28", "2026-12-28T09:00:00Z", 3600), x2 = w("1.1", "2026-12-28", "2026-12-29T09:00:00Z", 3600);
var x3 = w("6.2", "2026-12-28", "2026-12-30T09:00:00Z", 3600);
r = P.compute([x1, x2], [], "2026-12-30");
check("a session from another block does not complete the week", r.fullWeeks === 0);
r = P.compute([x1, x2, x3], [], "2026-12-31");
check("the week's own second session does", r.fullWeeks === 1 && r.byWorkout[x3.id].parts.some(function (x) { return x.kind === "week"; }));

// 7 · stopped early (30 Dec 2026): its share of the 100, heavier-than-ever, nothing else.
var e1 = w("6.1", "2026-12-28", "2026-12-28T09:00:00Z", 3600);
var e2 = Object.assign(w("6.2", "2026-12-28", null, 600), { started_at: "2026-12-29T09:00:00Z", done_share: 0.38 });
r = P.compute([e1, e2], [{ workout_id: e1.id, exercise_id: "a", weight: 20 }, { workout_id: e2.id, exercise_id: "a", weight: 25 }], "2026-12-30");
check("stopped early earns its share, rounded to 10", r.byWorkout[e2.id].parts[0].pts === 40);
check("…and heavier than ever", r.byWorkout[e2.id].points === 50);
check("…but is no full week and no workout in the count", r.fullWeeks === 0 && r.workouts === 1);
var e3 = Object.assign(w("6.2", "2026-12-28", null, 5), { started_at: "2026-12-29T10:00:00Z", done_share: 0 });
var e4 = Object.assign(w("6.2", "2026-12-28", null, 5), { started_at: "2026-12-29T11:00:00Z" });   // still running: no share at all
r = P.compute([e1, e3, e4], [], "2026-12-30");
check("nothing done, or still running, earns nothing", r.total === 100 && !r.byWorkout[e3.id] && !r.byWorkout[e4.id]);
var e5 = Object.assign(w("6.1", "2026-12-21", null, 60), { started_at: "2026-12-22T09:00:00Z", done_share: 0.9 });
r = P.compute([e5, e1], [], "2026-12-30");
check("a short stopped run does not make the next one “faster”", !r.byWorkout[e1.id].parts.some(function (x) { return x.kind === "faster"; }));

console.log(failures ? "\n" + failures + " FAILED" : "\nall passed");
process.exit(failures ? 1 : 0);
