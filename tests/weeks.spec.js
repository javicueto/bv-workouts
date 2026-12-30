// Which week a workout counts for, and where it shows (Javier, 28 Dec 2026).
const { test, expect, weekStart, finishedWorkout, runToEnd } = require("./support/app");

async function finishFrom(app, page) {
  await runToEnd(page);
  await page.locator('[data-act="finish"]').click();
  await app.synced();
  return (await app.db()).freeco_workouts;
}

test("an old session started from its old week is filed under THIS week and shows as an extra", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/week/" + weekStart(-12));                 // block 1, three months back
  await expect(page.locator("h1")).toHaveText("Block 1");
  await page.locator(".day-card").first().getByRole("link", { name: "Start" }).click();
  const rows = await finishFrom(app, page);
  expect(rows[0]).toMatchObject({ session_key: "1.1", week_start: weekStart(0) });
  await page.locator(".celebrate").getByRole("button").first().click();
  // Home is this week: 6.1 and 6.2 are still to do, and 1.1 is listed under them.
  await expect(page.locator(".extras")).toContainText("Workout 1.1");
  await expect(page.locator(".day-card").first().getByRole("link", { name: "Start" })).toBeVisible();
});

test("last week's session made up now still counts for last week", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/week/" + weekStart(-1));                  // block 5, week 3
  await page.locator(".day-card").first().getByRole("link", { name: "Start" }).click();
  const rows = await finishFrom(app, page);
  expect(rows[0]).toMatchObject({ session_key: "5.1", week_start: weekStart(-1) });
});

test("next week's session done early counts for next week", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/week/" + weekStart(1));
  await page.locator(".day-card").first().getByRole("link", { name: "Start" }).click();
  const rows = await finishFrom(app, page);
  expect(rows[0]).toMatchObject({ session_key: "6.1", week_start: weekStart(1) });
});

test("Do it again from an old workout's record is filed under this week", async ({ app, page }) => {
  await page.clock.install();
  const old = finishedWorkout("1.1", weekStart(-12), { daysAgo: 84 });
  await app.open("#/h/" + old.id, { seed: { freeco_workouts: [old] } });
  await page.getByRole("link", { name: "Do it again" }).click();
  const rows = await finishFrom(app, page);
  const fresh = rows.find((r) => r.id !== old.id);
  expect(fresh).toMatchObject({ session_key: "1.1", week_start: weekStart(0) });
});

test("a cardio day is filed under the week it is done in", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/run/cardio-casillas");
  const rows = await finishFrom(app, page);
  expect(rows[0]).toMatchObject({ session_key: "cardio-casillas", kind: "cardio", week_start: weekStart(0) });
});

test("Mark as done from an old week files it under the date's week and lands there", async ({ app, page }) => {
  const noon = new Date(); noon.setHours(12, 0, 0, 0);
  await page.clock.install({ time: noon });
  await app.open("#/week/" + weekStart(-12));
  await page.locator(".day-card").first().getByRole("link", { name: "Mark as done" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await app.synced();
  expect((await app.db()).freeco_workouts[0]).toMatchObject({ session_key: "1.1", week_start: weekStart(0), logged_manually: true });
  await expect(page.locator(".week-nav__label")).toContainText("This week");
  await expect(page.locator(".extras")).toContainText("Workout 1.1");
});

test("Home does not show a deleted workout as done", async ({ app, page }) => {
  const done = finishedWorkout("6.1", weekStart(0));
  await app.open("#/", { seed: { freeco_workouts: [done] } });
  await expect(page.locator(".day-card").first()).toContainText("Done ✓");
  await page.locator(".day-card").first().locator(".day-card__main").click();
  await page.getByRole("button", { name: "Delete this workout" }).click();
  await page.waitForTimeout(450);        // a dialog ignores a tap within 400 ms of the one that opened it (double taps)
  await page.locator(".sheet").getByRole("button").last().click();
  await app.synced();
  // The server stops answering: Home must not fall back on what it knew before the delete.
  await page.evaluate(() => { window.__fake.hang(true); });
  await app.go("#/");
  await expect(page.locator(".day-card").first().getByRole("link", { name: "Start" })).toBeVisible();
});

test("Mark as done just after midnight saves with the times it proposes", async ({ app, page }) => {
  const late = new Date(); late.setHours(0, 10, 0, 0);
  await page.clock.install({ time: late });
  await app.open("#/log/1.1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await app.synced();
  const row = (await app.db()).freeco_workouts[0];
  expect(row).toMatchObject({ session_key: "1.1", logged_manually: true, duration_seconds: 75 * 60 });
});
