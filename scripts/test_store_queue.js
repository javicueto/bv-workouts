#!/usr/bin/env node
/* Offline-queue tests for freecokiletics/store.js, run in Node with a fake
 * supabase-js. No network, no browser.
 *
 *   node scripts/test_store_queue.js
 *
 * What is asserted is the OUTCOME — which rows reached the fake server and
 * what is left in the fake localStorage — not that some function was called.
 *
 *   1. A set logged DURING a slow upload still reaches the server. (The old
 *      flush wrote back a stale copy of the queue and lost it.)
 *   2. A row the server refuses for what it is (a code) is dropped and kept in
 *      freeco.dropped; the rows behind it still go through.
 *   3. A dead network leaves the queue intact and retries later.
 *   4. A request that never answers times out instead of hanging.
 *   5. Sign-out clears the account's keys and leaves device preferences.
 *   6. A discarded / deleted workout leaves no weights behind: nothing of it
 *      uploads, and the local "last time" copy goes back to the workout before
 *      (Javier, 13 Sep 2026).
 *   7. Online, the server is "last time": stuck local weights nobody can trace
 *      are replaced (and removed from the phone), which is how weights from a
 *      discarded workout kept coming back (Javier, 14 Sep 2026).
 *   8. …except a workout still waiting to upload, whose weights stay.
 *   9. A workout restarted and discarded within minutes restores the one
 *      before — sessions are told apart by workout, not by a 12-hour window.
 *  10. Offline, Home's done weeks come from the saved copy, a session finished
 *      offline counts at once, a deleted one is gone at once, and weeks the
 *      copy never covered still say they can't be checked (16 Sep 2026).
 *  11. Offline, History and a recent workout (with its weights) open from the
 *      saved copies, with sets still waiting to upload counted in.
 *  12. The celebration's points input: offline it uses Social's saved copy
 *      plus the queue, so the workout just finished counts with its weights;
 *      with no copy at all it says it is partial.
 *  13. A workout that finishes uploading WHILE Home's read is in flight still
 *      shows as done — the read began before it existed and the queue no
 *      longer holds it (Javier, 21 Sep 2026: done only after a refresh).
 */
"use strict";
var fs = require("fs"), path = require("path"), vm = require("vm");

function fakeStorage() {
  var m = {};
  return { getItem: function (k) { return k in m ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); },
           removeItem: function (k) { delete m[k]; }, _m: m };
}
function makeWindow(server) {
  var w = { addEventListener: function () {} };
  w.window = w;
  w.document = { addEventListener: function () {}, visibilityState: "visible" };
  w.navigator = { onLine: true };
  w.localStorage = fakeStorage();
  w.crypto = { randomUUID: function () { return "id-" + Math.random().toString(16).slice(2); } };
  w.setTimeout = setTimeout; w.clearTimeout = clearTimeout; w.setInterval = function () {}; w.console = console;
  w.Promise = Promise; w.Date = Date; w.JSON = JSON; w.Math = Math; w.Object = Object; w.Error = Error; w.String = String;
  w.FREECO_CONFIG = { supabaseUrl: "https://x.supabase.co", supabaseKey: "k" };
  w.supabase = { createClient: function () { return server.client; } };
  return w;
}
/* A fake supabase-js client: every builder resolves through server.respond(op). */
function fakeServer() {
  var srv = { rows: [], respond: null, signedOut: 0 };
  function builder(table, kind, payload) {
    var op = { table: table, kind: kind, payload: payload };
    var p = { eq: function () { return p; }, then: function (ok, ko) { return srv.respond(op).then(ok, ko); } };
    return p;
  }
  srv.client = {
    auth: { getSession: function () { return Promise.resolve({ data: { session: { user: { id: "u1" } } } }); },
            signOut: function () { srv.signedOut++; return Promise.resolve({}); } },
    from: function (table) {
      return { upsert: function (row) { return builder(table, "upsert", row); },
               delete: function () { return builder(table, "delete", null); },
               // Reads (lastForExercises): every filter is a no-op, the rows are srv.selectRows.
               select: function () {
                 var self = function () { return c; }, single = false;
                 var c = { eq: self, in: self, order: self, limit: self, gte: self, not: self,
                           maybeSingle: function () { single = true; return c; },
                           then: function (ok, ko) {
                             if (srv.selectHang) return new Promise(function () {}).then(ok, ko);   // a read that never answers
                             // srv.selectFor(table) answers per table; srv.selectRows answers every read.
                             var rows = srv.selectFor ? srv.selectFor(table) : (srv.selectRows || []);
                             // srv.selectAfter: a read that answers only once that promise settles.
                             return Promise.resolve(srv.selectAfter).then(function () {
                               return { data: single ? (rows[0] || null) : rows, error: null };
                             }).then(ok, ko);
                           } };
                 return c;
               } };
    },
  };
  srv.accept = function (op) { srv.rows.push(op.payload); return Promise.resolve({ data: op.payload, error: null }); };
  return srv;
}
function loadStore(w) {
  // points.js too: the store asks it which workouts count.
  w.Points = require(path.join(__dirname, "..", "freecokiletics", "points.js"));
  var src = fs.readFileSync(path.join(__dirname, "..", "freecokiletics", "store.js"), "utf8");
  vm.runInNewContext(src, w);
  return w.Store;
}
var failures = 0;
function check(name, cond) { console.log((cond ? "  ok   " : "  FAIL ") + name); if (!cond) failures++; }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function test1_logDuringSlowUpload() {
  console.log("1. a set logged during a slow upload is not lost");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  var gate;                                  // the first upload waits on this
  srv.respond = function (op) {
    if (op.payload && op.payload.id === "w1") return new Promise(function (r) { gate = function () { r(srv.accept(op)); }; });
    return srv.accept(op);
  };
  Store.saveWorkout({ id: "w1", user_id: "u1" });          // starts a flush that stalls on the server
  await sleep(20);
  Store.saveSet({ id: "s1", workout_id: "w1", user_id: "u1", exercise_id: "e", round: 1, weight: 40, reps: 10, done_at: new Date().toISOString() });
  check("two ops queued while the first is in flight", Store.pending() === 2);
  gate();                                                   // the slow upload lands now
  await sleep(50);
  var ids = srv.rows.map(function (r) { return r.id; });
  check("workout reached the server", ids.indexOf("w1") !== -1);
  check("the set logged meanwhile reached the server too", ids.indexOf("s1") !== -1);
  check("queue is empty afterwards", Store.pending() === 0);
}

async function test2_refusedRowIsDroppedNotWedged() {
  console.log("2. a refused row is set aside and the rest still go through");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  srv.respond = function (op) {
    if (op.payload && op.payload.id === "bad") return Promise.resolve({ data: null, error: { code: "23503", message: "fk" }, status: 409 });
    return srv.accept(op);
  };
  Store.saveSet({ id: "bad", workout_id: "nope", exercise_id: "e", round: 1 });
  Store.saveSet({ id: "good", workout_id: "w", exercise_id: "e", round: 1 });
  await sleep(50);
  check("the good row landed", srv.rows.some(function (r) { return r.id === "good"; }));
  check("queue drained", Store.pending() === 0);
  var dropped = JSON.parse(w.localStorage.getItem("freeco.dropped") || "[]");
  check("the refused row is kept in freeco.dropped", dropped.length === 1 && dropped[0].op.row.id === "bad");
}

async function test3_deadNetworkKeepsQueue() {
  console.log("3. a dead network keeps everything for later");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  srv.respond = function () { return Promise.resolve({ data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 }); };
  Store.saveSet({ id: "s1", workout_id: "w", exercise_id: "e", round: 1 });
  Store.saveSet({ id: "s2", workout_id: "w", exercise_id: "e", round: 2 });
  await sleep(50);
  check("nothing reached the server", srv.rows.length === 0);
  check("both rows still queued", Store.pending() === 2);
  srv.respond = srv.accept;                                 // signal is back
  await Store.flush();
  check("both land on the next flush, in order", srv.rows.map(function (r) { return r.id; }).join() === "s1,s2");
}

async function test4_hangingRequestTimesOut() {
  console.log("4. a request that never answers times out (8s) and the row is kept");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  var realTimeout = w.setTimeout;
  // Shrink the 8s timeout to 30ms for the test by intercepting the timer.
  w.setTimeout = function (fn, ms) { return realTimeout(fn, ms === 8000 ? 30 : ms); };
  Store = loadStore(w);
  srv.respond = function () { return new Promise(function () {}); };   // never resolves
  srv.selectHang = true;                                                 // reads never answer either
  Store.saveSet({ id: "s1", workout_id: "w", exercise_id: "e", round: 1 });
  var t0 = Date.now();
  await Store.flush();
  check("flush returned instead of hanging", Date.now() - t0 < 1000);
  check("row still queued for the next attempt", Store.pending() === 1);
  var threw = false;
  try { await Store.history("u1", 10); } catch (e) { threw = true; }
  // history() goes through a builder our fake does not fully mimic (select/order/limit);
  // the assertion that matters is that a read either resolves or throws — never hangs.
  check("a read that cannot complete throws rather than hanging", threw);
}

async function test5_signOutClearsAccountKeys() {
  console.log("5. sign-out clears the account's keys and leaves device preferences");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  srv.respond = function () { return Promise.resolve({ data: null, error: { message: "Failed to fetch" }, status: 0 }); };
  Store.saveSet({ id: "s1", workout_id: "w", exercise_id: "e", round: 1, weight: 40 });
  await sleep(30);
  w.localStorage.setItem("freeco.plan", "{}"); w.localStorage.setItem("freeco.session", "{}");
  w.localStorage.setItem("freeco.theme", "light"); w.localStorage.setItem("freeco.installHidden", "1");
  w.localStorage.setItem("freeco.sound", "off");
  ["freeco.copy.done", "freeco.copy.history", "freeco.copy.workouts"].forEach(function (k) { w.localStorage.setItem(k, "{}"); });
  await Store.signOut();
  ["freeco.queue", "freeco.plan", "freeco.session", "freeco.lastWeights",
   "freeco.copy.done", "freeco.copy.history", "freeco.copy.workouts"].forEach(function (k) {
    check(k + " is gone", w.localStorage.getItem(k) === null);
  });
  check("freeco.theme stays", w.localStorage.getItem("freeco.theme") === "light");
  check("freeco.installHidden stays", w.localStorage.getItem("freeco.installHidden") === "1");
  check("freeco.sound (mute) stays", w.localStorage.getItem("freeco.sound") === "off");
  check("supabase signOut was called", srv.signedOut === 1);
}

async function test6_discardedWorkoutLeavesNoWeights() {
  console.log("6. a discarded workout leaves no weights behind");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  var ops = [];
  var dead = function () { return Promise.resolve({ data: null, error: { message: "Failed to fetch" }, status: 0 }); };
  srv.respond = dead;                                       // offline in the gym
  var twoDaysAgo = new Date(Date.now() - 2 * 864e5).toISOString(), now = new Date().toISOString();
  Store.saveSet({ id: "a1", workout_id: "wA", exercise_id: "e", round: 1, weight: 20, reps: 10, done_at: twoDaysAgo });
  Store.saveWorkout({ id: "wB", user_id: "u1" });
  Store.saveSet({ id: "b1", workout_id: "wB", exercise_id: "e", round: 1, weight: 30, reps: 10, done_at: now });
  Store.saveSet({ id: "b2", workout_id: "wB", exercise_id: "f", round: 1, weight: 12, reps: 10, done_at: now });
  await sleep(30);
  var last = await Store.lastForExercises(["e", "f"], "u1");
  check("before the discard, last time shows the new workout (30 kg)", last.e && last.e.weight === 30 && last.f && last.f.weight === 12);
  await Store.deleteWorkout("wB");
  last = await Store.lastForExercises(["e", "f"], "u1");
  check("after it, last time is the workout before (20 kg)", last.e && last.e.weight === 20 && last.e.byRound[1].weight === 20);
  check("an exercise only the discarded workout had has no last time", !last.f);
  var q = JSON.parse(w.localStorage.getItem("freeco.queue") || "[]");
  check("nothing of the discarded workout is left to upload",
        !q.some(function (op) { return (op.row && (op.row.id === "wB" || op.row.workout_id === "wB")); }));
  srv.respond = function (op) { ops.push(op); return srv.accept(op); };   // signal is back
  await Store.flush();
  check("its sets never reach the server", !ops.some(function (op) { return op.payload && op.payload.workout_id === "wB"; }));
  check("the server is told to delete it", ops.some(function (op) { return op.table === "freeco_workouts" && op.kind === "delete"; }));
  check("the earlier workout's set still uploads", ops.some(function (op) { return op.payload && op.payload.id === "a1"; }));
}

async function test7_serverReplacesStuckLocalWeights() {
  console.log("7. online, stuck local weights are replaced by what the server has");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  srv.respond = srv.accept;
  var now = Date.now(), twoDaysAgo = new Date(now - 2 * 864e5).toISOString();
  // What a phone still had from a workout discarded before workout ids existed.
  w.localStorage.setItem("freeco.lastWeights", JSON.stringify({
    e: { weight: 30, reps: 10, at: now, byRound: { 1: { weight: 30, reps: 10 } } },
    g: { weight: 12, reps: 10, at: now, byRound: { 1: { weight: 12, reps: 10 } } }
  }));
  srv.selectRows = [{ exercise_id: "e", workout_id: "wReal", round: 1, weight: 20, reps: 10, done_at: twoDaysAgo }];
  var last = await Store.lastForExercises(["e", "g"], "u1");
  check("last time is the server's 20 kg, not the stuck 30", last.e && last.e.weight === 20);
  check("an exercise the server has no record of has no last time", !last.g);
  var local = JSON.parse(w.localStorage.getItem("freeco.lastWeights"));
  check("the phone's copy is healed too (works offline afterwards)", local.e && local.e.weight === 20 && !local.g);
}

async function test8_waitingWorkoutKeepsLocalWeights() {
  console.log("8. a workout still waiting to upload keeps its weights");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  srv.respond = function () { return Promise.resolve({ data: null, error: { message: "Failed to fetch" }, status: 0 }); };
  var twoDaysAgo = new Date(Date.now() - 2 * 864e5).toISOString();
  Store.saveSet({ id: "n1", workout_id: "wNew", exercise_id: "e", round: 1, weight: 25, reps: 10, done_at: new Date().toISOString() });
  await sleep(30);
  srv.selectRows = [{ exercise_id: "e", workout_id: "wOld", round: 1, weight: 20, reps: 10, done_at: twoDaysAgo }];
  var last = await Store.lastForExercises(["e"], "u1");
  check("the waiting workout's 25 kg wins over the server's older 20", last.e && last.e.weight === 25);
}

async function test9_restartWithinMinutes() {
  console.log("9. restarted and discarded within minutes: the workout before comes back");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  srv.respond = function () { return Promise.resolve({ data: null, error: { message: "Failed to fetch" }, status: 0 }); };
  w.navigator.onLine = false;                              // local copy only
  var t = Date.now();
  Store.saveSet({ id: "a1", workout_id: "wA", exercise_id: "e", round: 1, weight: 30, reps: 10, done_at: new Date(t - 5 * 60000).toISOString() });
  Store.saveSet({ id: "b1", workout_id: "wB", exercise_id: "e", round: 1, weight: 25, reps: 10, done_at: new Date(t).toISOString() });
  await Store.deleteWorkout("wB");
  var last = await Store.lastForExercises(["e"], "u1");
  check("discarding the second brings back the first (30 kg), not the discarded 25", last.e && last.e.weight === 30);
  await Store.deleteWorkout("wA");
  last = await Store.lastForExercises(["e"], "u1");
  check("discarding the first too leaves nothing", !last.e);
}

async function test10_doneWeeksOffline() {
  console.log("10. offline, Home's done weeks come from the saved copy");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  srv.respond = function () { return Promise.resolve({ data: null, error: { message: "Failed to fetch" }, status: 0 }); };
  srv.selectFor = function () {
    return [{ id: "w1", user_id: "u1", session_key: "1.1", week_start: "2026-09-14",
              started_at: "2026-09-14T08:00:00Z", finished_at: "2026-09-14T09:00:00Z" }];
  };
  var online = await Store.doneByWeek("u1", "2026-09-07");
  check("online: the server's answer, not marked as a saved copy", online["2026-09-14"]["1.1"].id === "w1" && !Store.savedAt(online));
  w.navigator.onLine = false;
  Store.saveWorkout({ id: "w2", user_id: "u1", session_key: "1.2", week_start: "2026-09-14",
                      started_at: "2026-09-16T08:00:00Z", finished_at: "2026-09-16T09:00:00Z" });
  await sleep(20);
  var off = await Store.doneByWeek("u1", "2026-09-07");
  check("offline: the saved copy answers, marked with when it was saved", off["2026-09-14"]["1.1"].id === "w1" && !!Store.savedAt(off));
  check("offline: a session finished offline counts as done at once", !!off["2026-09-14"]["1.2"] && off["2026-09-14"]["1.2"].id === "w2");
  var threw = false;
  try { await Store.doneByWeek("u1", "2026-08-03"); } catch (e) { threw = true; }
  check("offline: weeks the copy never covered still can't be checked", threw);
  await Store.deleteWorkout("w1");
  var after = await Store.doneByWeek("u1", "2026-09-07");
  check("offline: a deleted workout is gone at once", !after["2026-09-14"]["1.1"]);
}

async function test13_doneDuringUpload() {
  console.log("13. a workout that uploads during Home's read still shows as done");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  var release, gate = new Promise(function (r) { release = r; });
  srv.respond = function (op) { return gate.then(function () { srv.rows.push(op); return { data: null, error: null, status: 201 }; }); };
  // The read answers with the server as it was when the read began (empty),
  // and only AFTER the upload has landed and left the queue.
  srv.selectFor = function () { return []; };
  var answer; srv.selectAfter = new Promise(function (r) { answer = r; });
  Store.saveWorkout({ id: "w9", user_id: "u1", session_key: "0.1", week_start: "2026-09-21",
                      started_at: "2026-09-21T08:00:00Z", finished_at: "2026-09-21T09:00:00Z" });
  var reading = Store.doneByWeek("u1", "2026-09-21");     // queue still holds w9 here
  var hist = Store.history("u1");
  release(); await sleep(30);                               // upload lands; the queue empties
  check("the upload finished while the read was in flight", JSON.parse(w.localStorage.getItem("freeco.queue") || "[]").length === 0 && srv.rows.length === 1);
  answer();
  var done = await reading;
  check("Home: the just-finished workout counts as done", !!(done["2026-09-21"] && done["2026-09-21"]["0.1"]));
  var h = await hist;
  check("History: it is listed too", h.some(function (x) { return x.id === "w9"; }));
}

async function test11_historyAndWorkoutOffline() {
  console.log("11. offline, History and a recent workout open from the saved copies");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  srv.respond = function () { return Promise.resolve({ data: null, error: { message: "Failed to fetch" }, status: 0 }); };
  srv.selectFor = function (table) {
    if (table === "freeco_sets") return [
      { id: "s1", workout_id: "w1", exercise_id: "e", round: 1, weight: 40, done_at: "2026-09-14T08:10:00Z" },
      { id: "s2", workout_id: "w1", exercise_id: "e", round: 2, weight: 42, done_at: "2026-09-14T08:20:00Z" }];
    return [{ id: "w1", user_id: "u1", session_key: "1.1", week_start: "2026-09-14", started_at: "2026-09-14T08:00:00Z",
              finished_at: "2026-09-14T09:00:00Z", freeco_sets: [{ count: 2 }] }];
  };
  await Store.warmOffline("u1");
  w.navigator.onLine = false;
  Store.saveSet({ id: "s3", workout_id: "w1", exercise_id: "e", round: 3, weight: 44, done_at: "2026-09-14T08:30:00Z" });
  await sleep(20);
  var hist = await Store.history("u1", 60);
  check("offline: History comes from the copy, marked saved", hist.length === 1 && hist[0].id === "w1" && !!Store.savedAt(hist));
  check("offline: a set still waiting to upload is counted", hist[0].set_count === 3);
  var wk = await Store.workout("w1");
  check("offline: the workout opens from the copy", !!wk && wk.id === "w1" && !!Store.savedAt(wk));
  var sets = await Store.setsFor("w1");
  check("offline: its weights are the copy plus the waiting set", sets.map(function (x) { return x.weight; }).join() === "40,42,44");
  var threw = false;
  try { await Store.setsFor("never-saved"); } catch (e) { threw = true; }
  check("offline: a workout never saved still says it can't be loaded", threw);
}

async function test12_pointsInputCountsTheJustFinished() {
  console.log("12. the celebration's points input counts the workout still uploading");
  var srv = fakeServer(), w = makeWindow(srv), Store = loadStore(w);
  srv.respond = function () { return Promise.resolve({ data: null, error: { message: "Failed to fetch" }, status: 0 }); };
  w.navigator.onLine = false;
  var none = await Store.pointsInput("u1");
  check("no saved copy: partial, and nothing invented", none.partial === true && none.workouts.length === 0);
  w.localStorage.setItem("freeco.copy.social", JSON.stringify({ user: "u1", at: "2026-09-17T10:00:00Z", d: {
    workouts: [{ id: "w1", user_id: "u1", session_key: "1.1", week_start: "2026-09-14", finished_at: "2026-09-14T09:00:00Z", duration_seconds: 3600 },
               { id: "x1", user_id: "u2", session_key: "1.1", week_start: "2026-09-14", finished_at: "2026-09-14T09:00:00Z", duration_seconds: 3600 }],
    bests: [{ workout_id: "w1", user_id: "u1", exercise_id: "e", weight: 40 }, { workout_id: "x1", user_id: "u2", exercise_id: "e", weight: 99 }],
    sets: [], profiles: [], reactions: [], comments: [] } }));
  Store.saveSet({ id: "s1", workout_id: "w2", exercise_id: "e", round: 1, weight: 42.5, done_at: "2026-09-16T08:10:00Z" });
  Store.saveSet({ id: "s2", workout_id: "w2", exercise_id: "e", round: 2, weight: 45, done_at: "2026-09-16T08:20:00Z" });
  Store.saveWorkout({ id: "w2", user_id: "u1", session_key: "1.2", week_start: "2026-09-14", started_at: "2026-09-16T08:00:00Z",
                      finished_at: "2026-09-16T09:00:00Z", duration_seconds: 3500 });
  await sleep(20);
  var r = await Store.pointsInput("u1");
  check("not partial when the copy exists", r.partial === false);
  check("only this person's workouts, the just-finished one included",
    r.workouts.map(function (x) { return x.id; }).sort().join() === "w1,w2");
  var b = r.bests.filter(function (x) { return x.workout_id === "w2"; });
  check("its heaviest weight comes from the queued sets (45)", b.length === 1 && b[0].weight === 45);
  check("the friend's bests are left out", !r.bests.some(function (x) { return x.weight === 99; }));
}

(async function () {
  await test1_logDuringSlowUpload();
  await test2_refusedRowIsDroppedNotWedged();
  await test3_deadNetworkKeepsQueue();
  await test4_hangingRequestTimesOut();
  await test5_signOutClearsAccountKeys();
  await test6_discardedWorkoutLeavesNoWeights();
  await test7_serverReplacesStuckLocalWeights();
  await test8_waitingWorkoutKeepsLocalWeights();
  await test9_restartWithinMinutes();
  await test10_doneWeeksOffline();
  await test13_doneDuringUpload();
  await test11_historyAndWorkoutOffline();
  await test12_pointsInputCountsTheJustFinished();
  console.log(failures ? "\n" + failures + " FAILED" : "\nall passed");
  process.exit(failures ? 1 : 0);
})();
