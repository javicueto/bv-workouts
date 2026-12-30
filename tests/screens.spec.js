// History, the record, the plan, the menu, sign-in — and what happens with a slow server.
const { test, expect, weekStart, finishedWorkout, USER } = require("./support/app");

test("History lists finished workouts with the app's own date format", async ({ app, page }) => {
  const done = finishedWorkout("6.1", weekStart(0));
  const partial = finishedWorkout("6.2", weekStart(0), { row: { finished_at: null } });
  // The unfinished one has a set logged; one with nothing in it is listed apart, as "empty".
  const set = { id: "s1", workout_id: partial.id, user_id: partial.user_id, exercise_id: "x", exercise_name: "X", block_letter: "A", round: 1, weight: 20, reps: 8, skipped: false, done_at: partial.started_at };
  await app.open("#/history", { seed: { freeco_workouts: [done, partial], freeco_sets: [set] } });
  const rows = page.locator(".card--tap");
  await expect(rows).toHaveCount(2);
  // "Mon 28 Dec ’26": weekday, day, month, two-digit year — never the phone's own format.
  await expect(page.locator(".card--tap", { hasText: "Workout 6.1" })).toContainText(/[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} ’\d\d/);
  // Each row says its state in words, the same words as its record.
  await expect(page.locator(".card--tap", { hasText: "Workout 6.1" }).locator(".badge")).toHaveText("Done ✓");
  await expect(page.locator(".card--tap", { hasText: "Workout 6.2" }).locator(".badge")).toHaveText("Stopped early");
});

test("History is grouped by week and says what each workout was", async ({ app, page }) => {
  const plan = finishedWorkout("6.1", weekStart(0));
  const cardio = finishedWorkout("cardio-zidane", weekStart(0), { row: { kind: "cardio", block: null, score: { B: [{ rounds: 7, reps: 3 }] } } });
  const ride = finishedWorkout("spin-fatburner-45", weekStart(-1), { daysAgo: 7, row: { kind: "cardio", block: null } });
  const old = finishedWorkout("5.2", weekStart(-3), { daysAgo: 21 });
  await app.open("#/history", { seed: { freeco_workouts: [plan, cardio, ride, old] } });
  await expect(page.locator(".hist__head")).toHaveText(["This week", "Last week", /^Week of \d/]);
  const thisWeek = page.locator(".hist section").first();
  await expect(thisWeek.locator(".card--tap")).toHaveCount(2);
  await expect(page.locator(".card--tap", { hasText: "Workout 6.1" })).toContainText("Block 6 · day 1");
  await expect(page.locator(".card--tap", { hasText: "Zidane" })).toContainText("Cardio day · 7 rounds + 3 reps");
  const rideRow = page.locator(".hist section").nth(1).locator(".card--tap");
  await expect(rideRow).toContainText("Spin ride");
  await expect(rideRow).not.toContainText("sets");
});

test("a session's own screen says Start and Mark as done, and the form's button is Save", async ({ app, page }) => {
  await app.open("#/view/6.1");
  await expect(page.getByRole("link", { name: "Start", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Mark as done", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
});

test("a finished workout opens with its record, and can be deleted", async ({ app, page }) => {
  const done = finishedWorkout("6.1", weekStart(0));
  await app.open("#/history", { seed: { freeco_workouts: [done] } });
  await page.locator(".card--tap", { hasText: "Workout 6.1" }).click();
  await expect(page.locator("h1")).toHaveText("Workout 6.1");
  await expect(page.locator(".record__label")).toContainText("Done ✓");
  await page.getByRole("button", { name: "Delete this workout" }).click();
  await page.waitForTimeout(450);        // a dialog ignores a tap within 400 ms of the one that opened it (double taps)
  await page.locator(".sheet").getByRole("button").last().click();           // confirm
  await app.synced();
  expect((await app.db()).freeco_workouts).toHaveLength(0);
});

test("an unfinished workout's record says so, not Done", async ({ app, page }) => {
  const partial = finishedWorkout("6.2", weekStart(0), { row: { finished_at: null } });
  await app.open("#/h/" + partial.id, { seed: { freeco_workouts: [partial] } });
  await expect(page.locator(".record__label")).toHaveText("Stopped early");
});

test("saving the plan keeps the blocks in the plan's own order", async ({ app, page }) => {
  // A plan with block 0 LAST: the editor used to sort it to the front on save.
  const blocks = [1, 2, 3, 4, 5, 6, 7, 8, 0].map((b) => ({ block: b, weeks: 2 }));
  await app.open("#/plan/edit", { seed: { freeco_plans: [{ user_id: USER.id, start_date: weekStart(-10), blocks }] } });
  await page.getByRole("button", { name: "More weeks for block 3" }).click();
  await page.getByRole("button", { name: "Save plan" }).click();
  await expect(page.locator("h1")).not.toHaveText("Change your plan");
  const saved = (await app.db()).freeco_plans[0].blocks;
  expect(saved.map((b) => b.block)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 0]);
  expect(saved.find((b) => b.block === 3).weeks).toBe(3);
});

test("the menu has the screens, and no Sound check", async ({ app, page }) => {
  await app.open("#/");
  await page.locator("#menu-btn").click();
  const menu = page.locator(".menu");
  await expect(menu).toBeVisible();
  for (const name of ["Plan", "Cardio days", "History", "Sign out"]) await expect(menu).toContainText(name);
  await expect(menu).not.toContainText("Sound check");
  // Still reachable by its address, for when sound needs diagnosing.
  await app.go("#/soundcheck");
  await expect(page.locator("h1")).toHaveText("Sound check");
});

test("signed out: the sign-in form; signing in opens Home @desktop", async ({ app, page }) => {
  await app.open("#/", { seed: { auth: null, users: { ["member" + "@" + "example.test"]: USER.id } } });
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Email").fill("member" + "@" + "example.test");
  await page.getByLabel("Password", { exact: true }).fill("a-test-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("h1")).toHaveText("Block 6");
});

test("an account that is not a member is told so", async ({ app, page }) => {
  await app.open("#/", { seed: { freeco_members: [] } });
  await expect(page.locator("#app")).toContainText("Not set up for Cokiletics");
});

test("Home is on screen before the server has said what is done", async ({ app, page }) => {
  await app.open("#/");
  // The server stops answering; opening Home again must still show the week at once.
  await page.evaluate(() => { window.__fake.hang(true); });
  await app.go("#/history");
  await app.go("#/");
  await expect(page.locator(".day-card h2")).toHaveText(["Workout 6.1", "Workout 6.2"], { timeout: 1000 });
});

test("starting a session while another is paused asks first, and Resume keeps it", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/run/6.2");
  await page.clock.fastForward(5000);
  await page.locator('.runner [data-act="next"]').click();                    // one step in
  await page.clock.fastForward(4000);
  await page.locator('[data-act="pause"]').click();
  await page.getByRole("button", { name: "Go home, resume later" }).click();
  await expect(page.locator(".resume-card")).toBeVisible();

  await page.locator(".day-card").first().getByRole("link", { name: "Start" }).click();   // 6.1, a different session
  const sheet = page.locator(".sheet");
  await expect(sheet).toContainText("Workout 6.2 is in progress");
  await page.waitForTimeout(450);        // a dialog ignores a tap within 400 ms of the one that opened it (double taps)
  await sheet.getByRole("button", { name: "Resume Workout 6.2" }).click();
  await expect(page.locator(".runner .head-title")).toHaveText("Workout 6.2");
  expect(await page.evaluate(() => Runner.current().i)).toBe(1);              // where it was left
});

test("small controls are still full tap targets, and one icon button draws them all", async ({ app, page }) => {
  const done = finishedWorkout("6.1", weekStart(0));
  await app.open("#/plan/edit", { seed: { freeco_workouts: [done] } });
  // The plan's − / + are the shared icon button, with an icon, not a typed glyph.
  const step = page.getByRole("button", { name: "More weeks for block 3" });
  await expect(step).toHaveClass(/iconbtn/);
  await expect(step.locator("svg")).toHaveCount(1);
  const box = await step.boundingBox();
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  // A record being edited: its boxes, Cancel and Save are all 44px tall.
  await app.go("#/h/" + done.id);
  await page.locator("[data-edit]").first().click();
  for (const sel of ["#times input[name=d]", "#times [data-cancel]", "#times .edit-save"]) {
    expect((await page.locator(sel).boundingBox()).height, sel).toBeGreaterThanOrEqual(44);
  }
});

test("the coach's note is a plain box with a label, never a coloured stripe", async ({ app, page }) => {
  await app.open("#/view/6.2");
  const note = page.locator(".note").first();
  await expect(note.locator(".note__by")).toHaveText("Coach");
  const edge = await note.evaluate((el) => { const c = getComputedStyle(el); return [c.borderLeftWidth, c.boxShadow]; });
  expect(edge).toEqual(["0px", "none"]);
});

test("the install card has no decorative icon", async ({ app, page }) => {
  await app.open("#/");
  await expect(page.locator(".install-card")).toBeVisible();
  await expect(page.locator(".install-card svg")).toHaveCount(0);
});
