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
  const post = page.locator(".post", { has: page.locator('[data-key="' + key + '"]') }).first();
  await expect(post.locator(".post__title")).toHaveText("Workout 6.1");
  await expect(post.locator(".post__head .badge")).toHaveText("Done ✓");
  await expect(post.locator(".post__stat")).toHaveCount(3);
  await expect(post.locator(".post__stats")).toContainText("+100");
  // A post is not a box: a line above it, no frame around it.
  expect(await post.evaluate((e) => { const c = getComputedStyle(e); return [c.borderTopWidth, c.borderLeftWidth, c.borderBottomWidth]; })).toEqual(["1px", "0px", "0px"]);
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
