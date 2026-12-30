// The look agreed on 30 Dec 2026, checked by what is painted: sharp corners,
// picture-first rounds, round squares, big-number timers, Social posts.
const { test, expect, weekStart, finishedWorkout, USER, FRIEND } = require("./support/app");

async function jumpTo(app, page, key, pick) {
  await page.clock.install();
  await app.open("#/run/" + key);
  await page.clock.fastForward(5000);
  await page.evaluate((src) => {
    const st = Runner.current(); st.i = st.steps.findIndex(new Function("s", "return " + src));
    localStorage.setItem("freeco.session", JSON.stringify(st));
  }, pick);
  await app.go("#/run/" + key + "?resume=1");
  for (let i = 0; i < 3; i++) await page.clock.runFor(1000);
}
const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });

test("a round shows its rounds as squares: done ticked, the current one numbered", async ({ app, page }) => {
  await jumpTo(app, page, "6.2", 's.kind === "round" && s.block === "E" && s.round === 2');
  // One picture to a screen reader, named in words.
  await expect(page.locator(".head-round")).toHaveAttribute("aria-label", "Round 2 of 3");
  const pips = page.locator(".head-round .pips");
  const seen = await pips.locator("i").evaluateAll((els) => els.map((e) => [e.className, e.textContent.trim(), !!e.querySelector("svg")]));
  expect(seen).toEqual([["done", "", true], ["now", "2", false], ["", "3", false]]);
});

test("a round card is picture first, with the reps the biggest thing under it", async ({ app, page }) => {
  await jumpTo(app, page, "6.2", 's.kind === "round" && s.block === "E" && s.round === 2');
  const card = page.locator(".ex-card").first();
  const pic = await box(card.locator(".ex-card__pic")), bar = await box(card.locator(".ex-card__body")), whole = await box(card);
  expect(pic.bottom).toBeLessThanOrEqual(bar.top + 1);                 // the picture sits above the bar
  expect(pic.width).toBeGreaterThan(whole.width - 4);                  // edge to edge
  const size = (sel) => card.locator(sel).evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  expect(await size(".ex-card__target")).toBeGreaterThan(2 * (await size(".ex-card__name")));
  // The two cards of a round show pictures of the same size.
  const heights = await page.locator(".ex-card__pic").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(Math.abs(heights[0] - heights[1])).toBeLessThanOrEqual(1);
});

test("the weight field opens as one row inside its card, and the weight shows under the name", async ({ app, page }) => {
  await jumpTo(app, page, "6.2", 's.kind === "round" && s.block === "E" && s.round === 2');
  const card = page.locator(".ex-card").first();
  await card.locator("[data-logtoggle]").click();
  await card.locator("[data-w]").fill("60");
  const whole = await box(card);
  const parts = await card.locator(".logfield--step > button, .logfield--step > input").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height), r.right]; }));
  expect(parts).toHaveLength(4);
  for (const [top, height, right] of parts) {
    expect(top).toBe(parts[0][0]); expect(height).toBe(44);            // one row, every piece a full tap target
    expect(right).toBeLessThanOrEqual(whole.right);                    // nothing pushed out of the card
  }
  await expect(card.locator(".ex-card__kg")).toHaveText("60kg");
});

test("a timed hold starts from a button on its movement's picture", async ({ app, page }) => {
  await jumpTo(app, page, "6.2", 's.kind === "round" && s.block === "B" && s.round === 1');
  const card = page.locator(".ex-card", { has: page.locator("[data-hold]") }).first();
  const pic = await box(card.locator(".ex-card__pic")), btn = await box(card.locator("[data-hold]"));
  expect(btn.top).toBeGreaterThanOrEqual(pic.top); expect(btn.bottom).toBeLessThanOrEqual(pic.bottom);
  expect(btn.height).toBeGreaterThanOrEqual(44);
  await card.locator("[data-hold]").click();
  await expect(page.locator(".hold-screen .timerface__num")).toBeVisible();
});

test("a timer is its seconds, very large, over a straight bar", async ({ app, page }) => {
  await jumpTo(app, page, "6.2", 's.kind === "rest" && s.block === "E"');
  const num = await box(page.locator(".runner .timerface__num")), bar = await box(page.locator(".runner .timerface__bar"));
  expect(num.height).toBeGreaterThan(140);
  expect(bar.height).toBeLessThan(12); expect(bar.width).toBeGreaterThan(300);
  expect(bar.top).toBeGreaterThanOrEqual(num.bottom);
  await expect(page.locator(".runner circle")).toHaveCount(0);        // no ring
  // The bar empties as the time goes (the test's clock is stepped by hand, so no glide to read half way through).
  await page.addStyleTag({ content: ".timerface .arc { transition: none !important; }" });
  const dash = () => page.locator(".runner .timerface__bar .arc").evaluate((e) => parseFloat(getComputedStyle(e).strokeDashoffset));
  const before = await dash();
  for (let i = 0; i < 20; i++) await page.clock.runFor(1000);
  expect(await dash()).toBeGreaterThan(before + 10);
});

test("a Tabata, before it starts, is laid out as it runs: label, big number, a segment per cycle, movements, buttons at the bottom", async ({ app, page }) => {
  await jumpTo(app, page, "1.2", 's.kind === "tabata"');
  const tab = page.locator(".tabata");
  await expect(tab.locator(".stageline__label")).toHaveText("Ready");
  await expect(tab.locator(".stageline__side")).toHaveText("8 cycles · 3:50 min · alternating");
  const num = tab.locator(".timerface__num");
  await expect(num).toHaveText("20/10");
  expect(await num.evaluate((e) => getComputedStyle(e).fontFamily)).toContain("Big Shoulders");
  const n = await box(num), segs = await box(tab.locator(".tabata__cycles")), moves = await box(tab.locator(".tabata__moves")), start = await box(tab.locator("#tstart"));
  expect(n.height).toBeGreaterThan(120);
  await expect(tab.locator(".tabata__cycles i")).toHaveCount(8);
  // In order, nothing on top of anything else, left edges on one line.
  expect(segs.top).toBeGreaterThanOrEqual(n.bottom); expect(moves.top).toBeGreaterThan(segs.bottom); expect(start.top).toBeGreaterThan(moves.bottom);
  expect(Math.abs(segs.left - moves.left)).toBeLessThanOrEqual(1);
  // The buttons close the screen: Back and Skip block end 24px from the bottom.
  const last = await box(tab.locator('[data-act="skip"]'));
  expect(last.height).toBeGreaterThanOrEqual(44);
  expect(Math.round(812 - last.bottom)).toBe(24);
  if (process.env.SHOTS) await page.screenshot({ path: ".claude/scratch/ready.png" });
  // Start still starts it.
  await tab.locator("#tstart").click();
  for (let i = 0; i < 6; i++) await page.clock.runFor(1000);
  await expect(page.locator(".tabata.is-running .timerface__num")).toHaveText(/^\d+$/);
});

test("the pause screen starts at the top with the session's time, where you stopped and how long is left", async ({ app, page }) => {
  await jumpTo(app, page, "6.2", 's.kind === "round" && s.block === "E" && s.round === 2');
  await page.locator(".btn--pause").click();
  await page.waitForTimeout(500);                           // the layer has finished rising in
  const ps = page.locator(".pause-screen");
  await expect(ps.locator(".stageline__label")).toHaveText("Paused");
  await expect(ps.locator(".stageline__side")).toHaveText(/\d+ min left/);
  const label = await box(ps.locator(".stageline__label")), num = await box(ps.locator(".timerface__num"));
  expect(label.top).toBeLessThan(40); expect(Math.round(label.left)).toBe(16);
  expect(num.height).toBeGreaterThan(120);
  // Where you stopped: the session's own bar, on part E.
  await expect(ps.locator(".progress__letters .now")).toHaveText("E");
  await expect(ps.locator(".pause-screen__title")).toHaveText("Workout 6.2");
  // Resume is the one big button; the others are full tap targets; Discard stands apart.
  const hs = await ps.locator(".pause-screen__actions .btn").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height), r.bottom]; }));
  expect(hs[0][1]).toBeGreaterThan(hs[1][1]);
  for (const [, h] of hs) expect(h).toBeGreaterThanOrEqual(44);
  expect(hs[3][0] - (hs[2][0] + hs[2][1])).toBeGreaterThan(hs[2][0] - (hs[1][0] + hs[1][1]));
  expect(Math.round(812 - hs[3][2])).toBe(24);
  if (process.env.SHOTS) await page.screenshot({ path: ".claude/scratch/pause.png" });
});

test("a cardio part, before it starts, is laid out as it runs: Ready, the first clock, the movements, buttons at the bottom", async ({ app, page }) => {
  await jumpTo(app, page, "cardio-puyol", 's.kind === "intervals" && s.block === "B"');
  const iv = page.locator(".intervals");
  await expect(iv.locator(".stageline__label")).toHaveText("Ready");
  const num = iv.locator(".timerface__num");
  await expect(num).toHaveText("4:00");
  const n = await box(num), tiles = await box(iv.locator(".thumb-grid")), start = await box(iv.locator("#ivstart")), skip = await box(iv.locator('[data-act="skip"]'));
  expect(n.height).toBeGreaterThan(100);
  expect(Math.round(n.left)).toBeLessThanOrEqual(16);
  expect(tiles.top).toBeGreaterThan(n.bottom); expect(start.top).toBeGreaterThan(tiles.bottom);
  expect(skip.height).toBeGreaterThanOrEqual(44);
  expect(Math.round(812 - skip.bottom)).toBe(24);
  // Start still starts it, on the same number.
  await iv.locator("#ivstart").click();
  for (let i = 0; i < 6; i++) await page.clock.runFor(1000);
  await expect(page.locator(".intervals.is-running .stageline__label")).toHaveText("Set 1 of 5");
});

test("a cardio part with one movement shows it as one wide picture before it starts", async ({ app, page }) => {
  await jumpTo(app, page, "cardio-puyol", 's.kind === "intervals" && s.block === "A"');
  await expect(page.locator(".intervals .timerface__num")).toHaveText("9:00");
  const pic = await box(page.locator(".intervals .iv-gif img"));
  expect(pic.width).toBeGreaterThan(300);
  await expect(page.locator(".intervals .iv-move")).toHaveText("Stairmaster");
});

test("the end of a session: its time as the big number, Save & finish at the bottom, then the points", async ({ app, page }) => {
  await jumpTo(app, page, "6.2", 's.kind === "done"');
  const fin = page.locator(".finish");
  await expect(fin.locator(".stageline__label")).toHaveText("Session complete");
  await expect(fin.locator(".stageline__side")).toHaveText("0 sets logged");
  const num = fin.locator(".timerface__num");
  await expect(num).toHaveText(/^\d+:\d\d$/);
  expect((await box(num)).height).toBeGreaterThan(120);
  // The time is shown once: the header's small copy is not painted.
  expect(await page.locator(".head-right").evaluate((e) => getComputedStyle(e).visibility)).toBe("hidden");
  await expect(fin.locator(".finish__title")).toHaveText("Workout 6.2");
  const back = await box(fin.locator('[data-act="back"]'));
  expect(back.height).toBeGreaterThanOrEqual(44);
  expect(Math.round(812 - back.bottom)).toBe(24);
  // The big number keeps time.
  const before = await num.textContent();
  for (let i = 0; i < 3; i++) await page.clock.runFor(1000);
  expect(await num.textContent()).not.toBe(before);

  await fin.locator('[data-act="finish"]').click();
  for (let i = 0; i < 4; i++) await page.clock.runFor(1000);
  const cel = page.locator(".celebrate");
  await expect(cel.locator(".stageline__label")).toHaveText("Workout done");
  await expect(cel.locator(".celebrate__pts .timerface__num")).toHaveText("+100");
  await page.waitForTimeout(500);                           // the layer has finished rising in
  const pts = await box(cel.locator(".celebrate__pts .timerface__num")), done = await box(cel.locator("[data-done]"));
  expect(pts.height).toBeGreaterThan(120);
  expect(Math.round(pts.left)).toBeLessThanOrEqual(16);
  expect(Math.round(812 - done.bottom)).toBe(24);
  // Nothing runs off the right edge.
  const wide = await cel.evaluate((e) => [...e.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().right > 375.5).map((x) => x.className));
  expect(wide).toEqual([]);
});

test("a spin ride while it plays is left-aligned: terrain and zone, the position, the two figures, the time left", async ({ app, page }) => {
  await app.open("#/ride/spin-z2-45");
  await page.getByRole("button", { name: /Start ride/ }).click();
  const ride = page.locator("#ride");
  await expect(ride.locator(".stageline__label")).toHaveText("Warm-up");
  await expect(ride.locator(".stageline__side")).toContainText("Zone 1");
  await page.waitForTimeout(500);
  const pos = await box(ride.locator(".ride__pos")), nums = await box(ride.locator(".ride__nums")), left = await box(ride.locator(".timerface__num")), end = await box(ride.locator("#rend"));
  for (const b of [pos, nums, left]) expect(Math.round(b.left)).toBe(16);
  expect(nums.top).toBeGreaterThanOrEqual(pos.bottom); expect(left.top).toBeGreaterThan(nums.bottom);
  expect(end.height).toBeGreaterThanOrEqual(44);
  expect(end.top).toBeGreaterThan(left.bottom);
});

test("Sound check fits the screen: no step runs off the right edge", async ({ app, page }) => {
  await app.open("#/soundcheck");
  await page.waitForTimeout(500);                           // the screen has finished arriving
  const rights = await page.locator(".scheck__step").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)));
  expect(rights.length).toBeGreaterThan(5);
  expect([...new Set(rights)]).toEqual([359]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("the reference site's lock screen is left-aligned, and the coach's note has a label and no stripe", async ({ page }) => {
  await page.goto("../index.html");
  const title = await box(page.locator(".lock__title")), input = await box(page.locator(".lock__input")), btn = await box(page.locator(".lock__btn"));
  expect(Math.round(title.left)).toBe(16); expect(Math.round(input.left)).toBe(16);
  expect(title.top).toBeLessThan(140);
  await expect(page.locator(".lock__label")).toHaveText("Password");
  expect(btn.height).toBeGreaterThanOrEqual(44); expect(Math.round(btn.width)).toBe(Math.round(input.width));
  expect(await page.locator(".lock__title").evaluate((e) => getComputedStyle(e).fontFamily)).toContain("Big Shoulders");
  // Past the lock (the page's own key, as the gate stores it once the password is right).
  await page.evaluate(async () => {
    const t = await (await fetch("auth.js")).text();
    sessionStorage.setItem(/STORE_KEY = '([^']+)'/.exec(t)[1], /HASH = '([^']+)'/.exec(t)[1]);
  });
  await page.goto("../index.html#/w/6.2"); await page.reload();
  const note = page.locator(".info").first();
  await expect(note.locator(".info__label")).toHaveText("Coach");
  expect(await note.evaluate((e) => getComputedStyle(e).borderLeftWidth)).toBe("0px");
});

test("nothing in the app has a rounded corner", async ({ app, page }) => {
  for (const hash of ["#/", "#/view/6.2", "#/history", "#/social", "#/plan"]) {
    await app.open(hash, { seed: { freeco_workouts: [finishedWorkout("6.1", weekStart(0))] } });
    await page.waitForFunction(() => !/Loading…/.test(document.querySelector("#app").textContent));
    const round = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius) > 0).map((e) => e.tagName + "." + e.className).slice(0, 5));
    expect(round, hash).toEqual([]);
  }
});

test("a Social post says who, what and its figures, and a comment stands in its own block", async ({ app, page }) => {
  const mine = finishedWorkout("6.1", weekStart(0), { daysAgo: 1 });
  const theirs = finishedWorkout("6.1", weekStart(0), { row: { user_id: FRIEND.id } });
  const key = "w:" + theirs.id, now = new Date().toISOString();
  await app.open("#/social", { seed: {
    freeco_workouts: [mine, theirs],
    freeco_reactions: [{ id: "r1", item_key: key, item_owner: FRIEND.id, user_id: USER.id, emoji: "👏", created_at: now }],
    freeco_comments: [{ id: "c1", item_key: key, item_owner: FRIEND.id, user_id: USER.id, body: "Nice one", created_at: now }],
  } });
  // In the league the name leads and the level is the quieter line under it.
  const lead = page.locator(".league__card").first();
  const px = (sel) => lead.locator(sel).evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  expect(await px(".league__name")).toBeGreaterThan(await px(".league__status"));
  if (process.env.SHOTS) await page.screenshot({ path: ".claude/scratch/social_after.png", fullPage: true });
  const post = page.locator(".post", { has: page.locator('[data-key="' + key + '"]') }).first();
  await expect(post.locator(".post__title")).toHaveText("Workout 6.1");
  await expect(post.locator(".post__who .badge")).toHaveText("Done ✓");
  await expect(post.locator(".post__meta")).toContainText("+100 points");
  // A post is a box of its own, set apart from the next one.
  expect(await post.evaluate((e) => { const c = getComputedStyle(e); return [c.borderTopWidth, c.borderLeftWidth, c.borderBottomWidth]; })).toEqual(["1px", "1px", "1px"]);
  await expect(post.locator('.react[aria-pressed="true"]')).toContainText("1");
  await expect(post.locator(".comments .eyebrow")).toHaveText("1 comment");
  const said = post.locator(".comment");
  await expect(said.locator(".comment__text")).toHaveText("Nice one");
  // Its own block: a surface different from the page's, and text at reading size.
  const colours = await said.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(document.body).backgroundColor]);
  expect(colours[0]).not.toBe(colours[1]);
  expect(await said.locator(".comment__text").evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
  await expect(said.locator("[data-del]")).toBeVisible();
});
