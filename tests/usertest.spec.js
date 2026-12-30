// What the five test users broke on 30 Dec 2026, each kept from coming back.
const { test, expect, weekStart, finishedWorkout } = require("./support/app");

// Start a session and stand on the step `pick` describes.
async function sessionAt(app, page, key, pick) {
  await page.clock.install();
  await app.open("#/run/" + key);
  await page.clock.fastForward(5000);
  await page.evaluate((src) => {
    const st = Runner.current(); st.i = st.steps.findIndex(new Function("s", "return " + src));
    localStorage.setItem("freeco.session", JSON.stringify(st));
  }, pick);
  await app.go("#/"); await app.go("#/run/" + key + "?resume=1");
  for (let i = 0; i < 3; i++) await page.clock.runFor(1000);
  await page.waitForTimeout(450);
}
const THREE_CARDS = 's.kind === "round" && s.block === "B" && s.round === 1';     // 6.2's core circuit

for (const [width, height] of [[320, 568], [375, 667]]) {
  test("a three-movement round keeps its cards apart at " + width + " × " + height, async ({ app, page }) => {
    await page.setViewportSize({ width, height });
    await sessionAt(app, page, "6.2", THREE_CARDS);
    const boxes = await page.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; };
      return { cards: Array.from(document.querySelectorAll(".ex-card"), r), actions: r(document.querySelector(".runner .actions")),
               // a card holds all of its own text
               spill: Array.from(document.querySelectorAll(".ex-card"), (c) => c.scrollHeight - c.clientHeight) };
    });
    expect(boxes.cards).toHaveLength(3);
    for (let i = 1; i < 3; i++) expect(boxes.cards[i].top).toBeGreaterThanOrEqual(boxes.cards[i - 1].bottom);
    expect(boxes.actions.top).toBeGreaterThanOrEqual(boxes.cards[2].bottom);
    expect(Math.max(...boxes.spill)).toBeLessThanOrEqual(1);
  });
}

test("the weight row of a three-movement round opens inside its card, on top", async ({ app, page }) => {
  await sessionAt(app, page, "6.2", THREE_CARDS);
  await page.locator("[data-logtoggle]").first().click();
  const input = page.locator(".ex-card").first().locator("[data-w]");
  await expect(input).toBeVisible();
  await input.scrollIntoViewIfNeeded();
  const onTop = await input.evaluate((el) => {
    const b = el.getBoundingClientRect(), card = el.closest(".ex-card").getBoundingClientRect();
    return { hit: document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === el, inside: b.bottom <= card.bottom + 1 };
  });
  expect(onTop).toEqual({ hit: true, inside: true });
});

test("a double tap on Discard does not also confirm it", async ({ app, page }) => {
  await sessionAt(app, page, "6.2", 's.kind === "round" && s.block === "A" && s.round === 1');
  await page.locator('[data-act="pause"]').click();
  await page.waitForTimeout(500);
  const discard = page.locator('[data-p="discard"]');
  await discard.scrollIntoViewIfNeeded();
  const b = await discard.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  // The second tap of the pair lands where the dialog's own Discard has just appeared.
  const yes = await page.locator('.sheet [data-v="1"]').boundingBox();
  await page.mouse.click(yes.x + yes.width / 2, yes.y + yes.height / 2);
  await expect(page.locator(".sheet")).toBeVisible();
  expect(await page.evaluate(() => !!Runner.pending())).toBe(true);
  await page.waitForTimeout(450);                                        // a deliberate answer still works
  await page.locator('.sheet [data-v="1"]').click();
  await expect(page.locator(".sheet")).toHaveCount(0);
  expect(await page.evaluate(() => !!Runner.pending())).toBe(false);
});

test("the “in progress” question fits the screen, and a tap outside starts nothing", async ({ app, page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await sessionAt(app, page, "6.2", 's.kind === "round" && s.block === "A" && s.round === 2');
  await page.locator('[data-act="pause"]').click();
  await page.getByRole("button", { name: "Go home, resume later" }).click();
  await expect(page.locator(".resume-card")).toContainText(/Block A · round 2 of \d/);   // not "step 3/32"
  await page.locator(".day-card").first().getByRole("link", { name: "Start" }).click();
  const sheet = page.locator(".sheet");
  await expect(sheet).toContainText("Workout 6.2 is in progress");
  await page.waitForTimeout(450);
  const rights = await sheet.locator("button").evaluateAll((bs) => bs.map((x) => Math.round(x.getBoundingClientRect().right)));
  for (const r of rights) expect(r).toBeLessThanOrEqual(320 - 16);
  await page.mouse.click(160, 20);                                       // outside the sheet
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".resume-card")).toBeVisible();              // still Home, 6.2 still waiting
  expect(await page.evaluate(() => Runner.pending().key)).toBe("6.2");
});

test("deleting the running workout from History ends the session with it", async ({ app, page }) => {
  await sessionAt(app, page, "6.2", 's.kind === "round" && s.block === "A" && s.round === 1');
  await page.locator('.runner [data-act="next"]').click();               // one round logged: the row exists
  await page.clock.runFor(1000);
  await page.locator('[data-act="pause"]').click();
  await page.getByRole("button", { name: "Go home, resume later" }).click();
  await app.go("#/history");
  await expect(page.locator('a[href^="#/h/"]').first()).toContainText("In progress");
  await page.locator('a[href^="#/h/"]').first().click();
  await page.locator("#del").click();
  await page.waitForTimeout(450);
  await page.locator('.sheet [data-v="1"]').click();
  await expect(page.locator(".sheet")).toHaveCount(0);
  expect(await page.evaluate(() => !!Runner.pending())).toBe(false);
  await app.go("#/");
  await expect(page.locator(".resume-card")).toHaveCount(0);
});

test("a dialog or the pause screen does not follow you to another screen", async ({ app, page }) => {
  await sessionAt(app, page, "6.2", 's.kind === "round" && s.block === "A" && s.round === 1');
  await page.locator('[data-act="pause"]').click();
  await expect(page.locator(".pause-screen")).toBeVisible();
  await app.go("#/history");
  await page.clock.runFor(1000);
  await expect(page.locator(".pause-screen")).toHaveCount(0);
  await app.go("#/plan/edit");
  await page.locator('[data-d="1"]').first().click();
  await page.locator(".topbar a").first().click();                       // Back, with a change not saved
  await expect(page.locator(".sheet")).toContainText("Leave without saving?");
  await app.go("#/");
  await page.clock.runFor(1000);
  await expect(page.locator(".sheet")).toHaveCount(0);
});

test("Back in the browser during a rest, then Resume, skips no round", async ({ app, page }) => {
  await sessionAt(app, page, "6.2", 's.kind === "rest" && s.block === "C"');
  const at = await page.evaluate(() => Runner.current().i);
  await page.evaluate(() => { location.hash = "#/"; });                  // as the browser's Back does: no unmount first
  await expect(page.locator(".resume-card")).toBeVisible();
  await page.locator("#resume-go").click();
  for (let i = 0; i < 200; i++) await page.clock.runFor(1000);           // far past the rest's length
  // One step on (the rest ran out), never two.
  expect(await page.evaluate(() => Runner.current().i)).toBe(at + 1);
});

test("on a record, saving one block keeps what was typed in another", async ({ app, page }) => {
  const w = finishedWorkout("6.2", weekStart(0));
  await app.open("#/h/" + w.id, { seed: { freeco_workouts: [w] } });
  const forms = page.locator("form.vweights");
  await forms.nth(0).locator("[data-edit]").click();
  await forms.nth(0).locator("[data-one]").first().fill("40");
  await forms.nth(1).locator("[data-edit]").click();
  await forms.nth(1).locator("[data-one]").first().fill("22,5");
  await forms.nth(1).locator('button[type="submit"]').click();
  await app.synced();
  const weights = (await app.db()).freeco_sets.map((s) => Number(s.weight));
  expect(weights).toContain(40);
  expect(weights).toContain(22.5);
});

test("typed numbers: only numbers are saved, and a typed weight survives leaving the round", async ({ app, page }) => {
  await sessionAt(app, page, "6.2", 's.kind === "round" && s.block === "C" && s.round === 1');
  expect(await page.evaluate(() => ["12,5", " 20 ", "abc", "-5", "1e9", "1.234,5", "99999", ""].map(App.kg)))
    .toEqual([12.5, 20, null, null, null, null, 999, null]);
  expect(await page.evaluate(() => ["8", "-3", "8.5", "x"].map(App.count))).toEqual([8, null, null, null]);
  await page.locator("[data-logtoggle]").first().click();
  await page.locator("[data-w]").first().fill("abc");
  await expect(page.locator("[data-kg]").first()).toHaveText("");        // nothing that is not a number is shown as a weight
  await page.locator("[data-w]").first().fill("47,5");
  await page.locator('[data-act="pause"]').click();
  await page.getByRole("button", { name: "Go home, resume later" }).click();
  await page.locator("#resume-go").click();
  for (let i = 0; i < 2; i++) await page.clock.runFor(1000);
  await expect(page.locator("[data-kg]").first()).toContainText("47.5");
});

test("times: past midnight is accepted, the future and a mistyped year are not", async ({ app, page }) => {
  await app.open("#/");
  const r = await page.evaluate(() => {
    const d = (n) => App.dateVal(new Date(Date.now() - n * 864e5));
    return { midnight: App.timesFrom(d(2), "23:30", "00:20").seconds, back: App.timesFrom(d(2), "18:00", "09:00").error,
             old: !!App.timesFrom("1990-05-01", "18:00", "19:00").error, y26: !!App.timesFrom("0026-12-30", "18:00", "19:00").error,
             future: !!App.timesFrom(d(-1), "00:01", "00:30").error };
  });
  expect(r).toEqual({ midnight: 3000, back: "End has to be after start.", old: true, y26: true, future: true });
});

test("a WOD stopped early asks first, saves a score with no holes, and History still opens", async ({ app, page }) => {
  await sessionAt(app, page, "cardio-puyol", 's.kind === "intervals" && s.block === "B"');
  await page.locator("#ivstart").click();
  for (let i = 0; i < 8; i++) await page.clock.runFor(1000);             // 3 · 2 · 1 · Go!, then into set 1
  await page.locator("#ivend").click();
  await expect(page.locator(".sheet")).toContainText("Finish this part now?");
  await page.waitForTimeout(450);
  await page.locator('.sheet [data-v="1"]').click();
  await page.clock.runFor(1000);
  await expect(page.locator(".iv-done__h")).toBeVisible();
  await expect(page.locator("#iv .stageline__label")).toHaveText("Stopped early");
  await page.locator("[data-score-reps]").first().fill("9");
  const score = await page.evaluate(() => Runner.current().scores.B);
  expect(score.every((x) => x && typeof x === "object")).toBe(true);     // a hole here broke every screen that reads it
  // An older save with a hole must not break History either.
  expect(await page.evaluate(() => App.scoreText({ letter: "B", score: { kind: "reps", label: "Burpees" } }, { B: [{ reps: 9 }, null, { reps: 7 }] })))
    .toBe("9 · – · 7 burpees");
});

test("a session ended early is saved as stopped early, for part of the points", async ({ app, page }) => {
  await sessionAt(app, page, "6.2", 's.kind === "round" && s.block === "A" && s.round === 1');
  await page.locator('.runner [data-act="next"]').click();               // one round done
  await page.clock.runFor(1000);
  await page.locator('[data-act="pause"]').click();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "End and save now" }).click();
  await expect(page.locator(".celebrate .stageline__label")).toHaveText("Stopped early");
  await app.synced();
  const row = (await app.db()).freeco_workouts[0];
  expect(row.finished_at).toBeNull();
  expect(Number(row.done_share)).toBeGreaterThan(0);
  expect(Number(row.done_share)).toBeLessThan(0.5);
  await page.locator(".celebrate [data-done]").click();
  await page.clock.runFor(1000);
  // Home does not call the day done.
  await expect(page.locator(".day-card").nth(1).getByRole("link", { name: "Start" })).toBeVisible();
});

test("the two explanations open from their links", async ({ app, page }) => {
  await app.open("#/social");
  await page.getByRole("button", { name: "How points work" }).click();
  await expect(page.locator(".sheet")).toContainText("Finish a workout");
  await expect(page.locator(".sheet")).toContainText("Stopped early: part of the 100, no extras");
  await page.locator(".sheet [data-v]").click();
  await app.go("#/cardio");
  await page.getByRole("button", { name: "Words used" }).click();
  await expect(page.locator(".sheet")).toContainText("As many rounds as possible in the time");
  const fits = await page.locator(".sheet").evaluate((el) => { const b = el.getBoundingClientRect(); return b.top >= 0 && b.right <= innerWidth; });
  expect(fits).toBe(true);
});

test("Casillas rows on a rowing machine of its own", async ({ app, page }) => {
  await app.open("#/view/cardio-casillas");
  await expect(page.locator("#app")).toContainText("Rower");
  expect(await page.evaluate(() => PROGRAMME.cardio.some((s) => JSON.stringify(s).includes("11379991")))).toBe(false);
});

// From the code review of 30 Dec 2026.
test("a ride stopped early is a workout in History, not an empty session", async ({ app, page }) => {
  const ride = finishedWorkout("spin-fatburner-45", weekStart(0), { row: { finished_at: null, duration_seconds: 1800, done_share: 0.67 } });
  await app.open("#/history", { seed: { freeco_workouts: [ride] } });
  await expect(page.locator("#app")).toContainText("Stopped early");
  await expect(page.locator("#clr")).toHaveCount(0);
});

test("a stopped workout given an end time on its record counts as finished", async ({ app, page }) => {
  const w = finishedWorkout("6.1", weekStart(0), { daysAgo: 1, row: { finished_at: null, duration_seconds: 900, done_share: 0.25 } });
  const finishedDay = w.started_at.slice(0, 10);
  await app.open("#/h/" + w.id, { seed: { freeco_workouts: [w] } });
  await page.locator("#times").getByRole("button", { name: "Edit" }).click();
  await page.locator('#times [name="d"]').fill(finishedDay);
  await page.locator('#times [name="en"]').fill("18:45");
  await page.locator("#times").getByRole("button", { name: "Save" }).click();
  await app.synced();
  const row = (await app.db()).freeco_workouts[0];
  expect(row.finished_at).not.toBeNull();
  expect(row.done_share).toBeNull();
});
