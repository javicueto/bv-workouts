/* A stand-in for supabase-js, for the browser tests only (tests/support/app.js
 * serves it in place of freecokiletics/vendor/supabase-js-*.min.js). The app's
 * own store.js runs unchanged on top of it, so the tests exercise the real
 * queue, saved copies and reads — only the server is fake.
 *
 * The "server" is a set of tables kept in localStorage under __fakedb, so it
 * survives a reload like a real one. A test seeds it before the page loads
 * (window.__SEED, see app.js) and reads it back with window.__fake.db().
 *
 * It implements what store.js uses and nothing more: auth (session, sign in /
 * out / up, reset, update), and from(table) with select / upsert / insert /
 * delete, the filters eq, neq, in, gte, not(col, "is", null), then order,
 * limit, range, single, maybeSingle. window.__fake.offline(true) makes every
 * request fail like a dead network; .hang(true) makes them never answer.
 */
(function () {
  "use strict";
  var KEY = "__fakedb";
  var TABLES = ["freeco_workouts", "freeco_sets", "freeco_plans", "freeco_members",
                "freeco_profiles", "freeco_reactions", "freeco_comments"];
  var KEYS = { freeco_plans: "user_id", freeco_members: "user_id", freeco_profiles: "user_id" };   // default: "id"
  var mode = { offline: false, hang: false };
  var listeners = [];

  function blank() { var d = { auth: null }; TABLES.forEach(function (t) { d[t] = []; }); return d; }
  function load() {
    var d;
    try { d = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { d = null; }
    if (!d) {
      d = blank();
      var seed = window.__SEED || {};
      Object.keys(seed).forEach(function (k) { d[k] = seed[k]; });
      save(d);
    }
    return d;
  }
  function save(d) { localStorage.setItem(KEY, JSON.stringify(d)); }
  function uid() { return "f" + Math.random().toString(16).slice(2, 10) + Date.now().toString(16); }

  function rowsOf(d, table) {
    // freeco_set_best is a view (db/008): the heaviest weight per workout and exercise.
    if (table === "freeco_set_best") {
      var best = {};
      d.freeco_sets.forEach(function (s) {
        if (s.weight == null || !(s.weight > 0)) return;
        var k = s.workout_id + "|" + s.user_id + "|" + s.exercise_id;
        if (!best[k] || s.weight > best[k].weight) best[k] = { workout_id: s.workout_id, user_id: s.user_id, exercise_id: s.exercise_id, weight: s.weight };
      });
      return Object.keys(best).map(function (k) { return best[k]; });
    }
    return d[table] || (d[table] = []);
  }

  function answer(fn) {
    if (mode.hang) return new Promise(function () {});
    if (mode.offline) return Promise.reject(new TypeError("Failed to fetch"));
    return new Promise(function (resolve) { setTimeout(function () { resolve(fn()); }, 0); });
  }

  function builder(table) {
    var st = { op: "select", filters: [], order: [], limit: null, range: null, one: null, cols: "*", payload: null, returning: false };
    var b = {
      select: function (cols) { if (st.op === "select") st.cols = cols || "*"; else st.returning = true; return b; },
      upsert: function (row) { st.op = "upsert"; st.payload = row; return b; },
      insert: function (row) { st.op = "insert"; st.payload = row; return b; },
      delete: function () { st.op = "delete"; return b; },
      eq: function (c, v) { st.filters.push(function (r) { return r[c] === v; }); return b; },
      neq: function (c, v) { st.filters.push(function (r) { return r[c] !== v; }); return b; },
      in: function (c, vs) { st.filters.push(function (r) { return vs.indexOf(r[c]) !== -1; }); return b; },
      gte: function (c, v) { st.filters.push(function (r) { return r[c] != null && r[c] >= v; }); return b; },
      not: function (c, op, v) { st.filters.push(function (r) { return op === "is" && v === null ? r[c] != null : r[c] !== v; }); return b; },
      order: function (c, o) { st.order.push({ c: c, asc: !(o && o.ascending === false) }); return b; },
      limit: function (n) { st.limit = n; return b; },
      range: function (a, z) { st.range = [a, z]; return b; },
      single: function () { st.one = "single"; return b; },
      maybeSingle: function () { st.one = "maybe"; return b; },
      then: function (ok, ko) { return answer(run).then(ok, ko); },
    };
    function match(r) { return st.filters.every(function (f) { return f(r); }); }
    function shape(rows) {
      if (st.one) {
        if (st.one === "single" && rows.length !== 1) return { data: null, error: { code: "PGRST116", message: "not one row" } };
        return { data: rows[0] || null, error: null };
      }
      return { data: rows, error: null };
    }
    function run() {
      var d = load(), key = KEYS[table] || "id";
      if (st.op === "select") {
        var rows = rowsOf(d, table).filter(match).map(function (r) { return Object.assign({}, r); });
        st.order.forEach(function (o) {
          rows.sort(function (a, b) { return (a[o.c] < b[o.c] ? -1 : a[o.c] > b[o.c] ? 1 : 0) * (o.asc ? 1 : -1); });
        });
        if (/freeco_sets\(count\)/.test(st.cols)) {
          rows.forEach(function (r) { r.freeco_sets = [{ count: d.freeco_sets.filter(function (s) { return s.workout_id === r.id; }).length }]; });
        }
        if (st.range) rows = rows.slice(st.range[0], st.range[1] + 1);
        if (st.limit != null) rows = rows.slice(0, st.limit);
        return shape(rows);
      }
      var user = d.auth && d.auth.user;
      if (st.op === "delete") {
        var gone = rowsOf(d, table).filter(match).map(function (r) { return r[key]; });
        d[table] = d[table].filter(function (r) { return gone.indexOf(r[key]) === -1; });
        // A workout's sets go with it (on delete cascade).
        if (table === "freeco_workouts") d.freeco_sets = d.freeco_sets.filter(function (s) { return gone.indexOf(s.workout_id) === -1; });
        save(d);
        return { data: null, error: null };
      }
      // upsert / insert: user_id defaults to the signed-in user, as the tables do.
      var row = Object.assign({}, st.payload);
      if (row.user_id == null && user && table !== "freeco_members") row.user_id = user.id;
      if (key === "id" && row.id == null) row.id = uid();
      if (row.created_at == null && (table === "freeco_reactions" || table === "freeco_comments")) row.created_at = new Date().toISOString();
      // A set whose workout does not exist is refused, like the foreign key would.
      if (table === "freeco_sets" && !d.freeco_workouts.some(function (w) { return w.id === row.workout_id; })) {
        return { data: null, error: { code: "23503", message: "workout not found" } };
      }
      var list = rowsOf(d, table), at = -1;
      for (var i = 0; i < list.length; i++) if (list[i][key] === row[key]) { at = i; break; }
      if (at >= 0 && st.op === "upsert") list[at] = Object.assign({}, list[at], row); else list.push(row);
      save(d);
      return st.returning ? shape([Object.assign({}, row)]) : { data: null, error: null };
    }
    return b;
  }

  function session(d) { return d.auth ? { user: d.auth.user, access_token: "fake" } : null; }
  function emit(event) { var s = session(load()); listeners.forEach(function (fn) { fn(event, s); }); }
  var auth = {
    getSession: function () { return Promise.resolve({ data: { session: session(load()) }, error: null }); },
    signInWithPassword: function (c) {
      return answer(function () {
        var d = load();
        if (c.password === "wrong") return { data: {}, error: { message: "Invalid login credentials" } };
        d.auth = { user: { id: (d.users || {})[c.email] || "user-" + c.email, email: c.email } };
        save(d); emit("SIGNED_IN");
        return { data: { user: d.auth.user, session: session(d) }, error: null };
      });
    },
    signUp: function (c) { return auth.signInWithPassword(c); },
    signOut: function () { return answer(function () { var d = load(); d.auth = null; save(d); emit("SIGNED_OUT"); return { error: null }; }); },
    resetPasswordForEmail: function () { return answer(function () { return { data: {}, error: null }; }); },
    updateUser: function () { return answer(function () { return { data: { user: (load().auth || {}).user }, error: null }; }); },
    onAuthStateChange: function (fn) { listeners.push(fn); return { data: { subscription: { unsubscribe: function () {} } } }; },
  };

  window.supabase = { createClient: function () { return { auth: auth, from: builder }; } };
  window.__fake = {
    db: load,
    set: function (fn) { var d = load(); fn(d); save(d); },
    offline: function (on) { mode.offline = !!on; },
    hang: function (on) { mode.hang = !!on; },
  };
})();
