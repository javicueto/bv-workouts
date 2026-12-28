const { test, expect, weekStart, finishedWorkout } = require("./support/app");

test("Home shows this week's two sessions @desktop", async ({ app, page }) => {
  await app.open("#/");
  await expect(page.locator("h1")).toHaveText("Block 6");
  await expect(page.locator(".day-card h2")).toHaveText(["Workout 6.1", "Workout 6.2"]);
  await expect(page.locator(".day-card").first().getByRole("link", { name: "Start" })).toBeVisible();
});

test("a session done this week shows as done, with Do it again", async ({ app, page }) => {
  await app.open("#/", { seed: { freeco_workouts: [finishedWorkout("6.1", weekStart(0))] } });
  const day1 = page.locator(".day-card").first();
  await expect(day1).toContainText("Done ✓");
  await expect(day1.getByRole("link", { name: "Do it again" })).toBeVisible();
  await expect(page.locator(".day-card").nth(1).getByRole("link", { name: "Start" })).toBeVisible();
});

test("a cardio day done this week is an extra line", async ({ app, page }) => {
  await app.open("#/", { seed: { freeco_workouts: [finishedWorkout("cardio-zidane", weekStart(0))] } });
  await expect(page.locator(".extras")).toContainText("Zidane");
});

test("the arrows move between weeks, and back to this week", async ({ app, page }) => {
  await app.open("#/");
  await page.getByRole("link", { name: /Next week/ }).click();
  await expect(page.locator(".week-nav__label")).toHaveCount(1);      // the swipe's preview copy has gone
  await expect(page.locator(".week-nav__label")).toContainText("Next week");
  await page.getByRole("link", { name: "Back to this week" }).click();
  await expect(page.locator(".week-nav__label")).toHaveCount(1);
  await expect(page.locator(".week-nav__label")).toContainText("This week");
});
