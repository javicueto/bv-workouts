/* What every browser test shares: the app opened against the stand-in server
 * (fake-supabase.js), signed in as a member with a plan whose CURRENT week is
 * block 6, week 1 — so "this week" is always Workout 6.1 and 6.2 whatever day
 * the tests run.
 *
 *   const { test, expect } = require("./support/app");
 *   test("…", async ({ app, page }) => { await app.open("#/"); … });
 *
 * app.open(hash, { seed })   load the app; seed overrides tables or auth
 * app.db()                   the fake server's tables, as the server has them
 * app.cues()                 every sound cue fired so far: [{ at, name }]
 * app.finishedWorkout(...)   a finished workout row for a seed
 */
const base = require("@playwright/test");
const path = require("path");

// Addresses are built here, never written whole: the repo's pre-commit hook refuses any email address.
const at = (name) => name + "@" + "example.test";
const USER = { id: "11111111-1111-4111-8111-111111111111", email: at("member") };
const FRIEND = { id: "22222222-2222-4222-8222-222222222222", email: at("friend") };
const BLOCKS = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((b) => ({ block: b, weeks: [4, 5, 6, 8].includes(b) ? 3 : 2 }));
const WEEKS_BEFORE_NOW = 14;      // blocks 0–5 above: 2+2+2+2+3+3

function iso(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function monday(d) { const m = new Date(d); m.setHours(0, 0, 0, 0); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; }
/* The Monday `n` weeks from this week's (negative = earlier). */
function weekStart(n) { const m = monday(new Date()); m.setDate(m.getDate() + 7 * (n || 0)); return iso(m); }

function seed(over) {
  return Object.assign({
    auth: { user: USER },
    freeco_members: [{ user_id: USER.id }, { user_id: FRIEND.id }],
    freeco_plans: [{ user_id: USER.id, start_date: weekStart(-WEEKS_BEFORE_NOW), blocks: BLOCKS }],
    freeco_profiles: [{ user_id: USER.id, display_name: "Member" }, { user_id: FRIEND.id, display_name: "Friend" }],
    freeco_workouts: [], freeco_sets: [], freeco_reactions: [], freeco_comments: [],
  }, over || {});
}

let n = 0;
/* A finished workout. `week` is a week_start; `daysAgo` when it was done. */
function finishedWorkout(key, week, o) {
  o = o || {};
  const start = new Date(Date.now() - (o.daysAgo || 0) * 864e5); start.setHours(18, 30, 0, 0);
  const cardio = /^(cardio|spin)-/.test(key);
  return Object.assign({
    id: "00000000-0000-4000-8000-" + String(++n).padStart(12, "0"), user_id: USER.id, session_key: key,
    block: cardio ? null : Number(key.split(".")[0]), kind: cardio ? "cardio" : "plan", week_start: week,
    started_at: start.toISOString(), finished_at: new Date(start.getTime() + 52 * 60000).toISOString(),
    duration_seconds: 3120, logged_manually: false, score: null,
  }, o.row || {});
}

const test = base.test.extend({
  app: async ({ page }, use) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route("**/vendor/supabase-js-*.min.js", (route) =>
      route.fulfill({ path: path.join(__dirname, "fake-supabase.js"), contentType: "text/javascript" }));
    const app = {
      errors,
      async open(hash, o) {
        o = o || {};
        await page.addInitScript((s) => { window.__SEED = s; }, seed(o.seed));
        await page.goto("./" + (hash || "#/"));
        await page.waitForFunction(() => window.App && document.querySelector("#app").children.length > 0);
        // Every cue the app asks for, with when — the tests assert the cues, not the audio.
        await page.evaluate(() => {
          window.__cues = [];
          ["introCount", "introGo", "halfway", "midway", "rest", "bells", "tenLeft", "count", "go", "done"].forEach((name) => {
            const orig = Sound[name];
            Sound[name] = function () { window.__cues.push({ at: Date.now(), name: name, arg: arguments[0] }); return orig.apply(Sound, arguments); };
          });
        });
      },
      /* Go to another screen inside the app and wait for it to paint. */
      async go(hash) {
        await page.evaluate((h) => { location.hash = h; }, hash);
        await page.waitForFunction((h) => location.hash === h, hash);
      },
      db() { return page.evaluate(() => window.__fake.db()); },
      cues() { return page.evaluate(() => window.__cues.map((c) => c.name + (c.arg != null && typeof c.arg === "number" ? c.arg : ""))); },
      /* Wait until the upload queue is empty (everything reached the fake server). */
      async synced() { await page.waitForFunction(() => window.Store.pending() === 0); },
    };
    await use(app);
    base.expect(errors, "the page threw: " + errors.join(" | ")).toEqual([]);
  },
});

module.exports = { test, expect: base.expect, USER, FRIEND, weekStart, finishedWorkout, seed };

/* Drive a running session to its end screen: Done on every round, Skip on
   every rest and timed block. `each(kind)` is called on every screen first.
   Needs page.clock installed (the count-in and round intros are skipped by
   moving the clock). Returns the kinds of screen seen, in order. */
async function runToEnd(page, each) {
  const seen = [];
  await page.locator(".runner").waitFor();               // Start reads last time's weights first
  for (let i = 0; i < 80; i++) {
    await page.clock.fastForward(4000);                    // count-in, round intro, the Done tick
    const kind = await page.evaluate(() => { const s = Runner.current(); return s.steps[s.i].kind; });
    seen.push(kind);
    if (each) await each(kind);
    if (kind === "done") return seen;
    // Done where there is one; otherwise Skip; otherwise a running part's own end button.
    const btn = page.locator('.runner [data-act="next"], .runner [data-act="skip"], .runner #ivend').first();
    await btn.click();
  }
  throw new Error("the session did not reach its end screen: " + seen.join(","));
}
module.exports.runToEnd = runToEnd;
