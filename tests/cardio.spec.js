const { test, expect } = require("./support/app");

test("the Cardio days list opens a day, and Back returns to the list", async ({ app, page }) => {
  await app.open("#/cardio");
  await page.locator(".cardio-card", { hasText: "Zidane" }).click();
  await expect(page.locator("h1")).toHaveText("Zidane");
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.locator("h1")).toHaveText("Cardio days");
});

test("tapping the session's name in a cardio session opens the whole workout", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/run/cardio-zidane");
  await page.clock.fastForward(5000);
  await page.locator('.runner [data-act="overview"]').click();
  const ov = page.locator(".overview");
  await expect(ov).toBeVisible();
  await expect(ov.locator(".eyebrow").first()).toContainText("Cardio day");
  await expect(ov).toContainText("Stairmaster");
  await expect(ov).toContainText("Box jump");                    // the WOD's movements
  await expect(ov.locator(".vstatus--now")).toHaveCount(1);      // where you are
  await ov.locator("[data-close]").click();
  await expect(ov).toHaveCount(0);
});

test("the same view opens in a plan session", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/run/6.2");
  await page.clock.fastForward(5000);
  await page.locator('.runner [data-act="overview"]').click();
  await expect(page.locator(".overview")).toContainText("Block 6 · session 2");
});
