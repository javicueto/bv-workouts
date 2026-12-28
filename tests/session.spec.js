const { test, expect, weekStart, runToEnd } = require("./support/app");

test("a plan session, from Start on Home to Save and finish", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/");
  await page.locator(".day-card").nth(1).getByRole("link", { name: "Start" }).click();
  await expect(page.locator(".runner")).toBeVisible();

  // Opening it wrote nothing: the workout row is created with the first round.
  expect((await app.db()).freeco_workouts).toHaveLength(0);

  const seen = await runToEnd(page);
  expect(seen[0]).toBe("warmup");
  expect(seen).toContain("round");
  await page.locator('[data-act="finish"]').click();

  // Saved once, finished, filed under this week, and shown as done on Home.
  await app.synced();
  const rows = (await app.db()).freeco_workouts;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ session_key: "6.2", week_start: weekStart(0), kind: "plan" });
  expect(rows[0].finished_at).toBeTruthy();
  await page.locator(".celebrate").getByRole("button").first().click();
  await expect(page.locator(".day-card").nth(1)).toContainText("Done ✓");
});

test("a weight typed on a round is saved with that round", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/run/6.2");
  await page.clock.fastForward(5000);
  await page.locator('.runner [data-act="next"]').click();        // warm-up done
  await page.clock.fastForward(4000);
  // Block A's second movement takes a weight: open its box and type one.
  const card = page.locator(".ex-card").nth(1);
  await card.locator(".logbtn").first().click();
  await card.locator("input[data-w]").fill("12.5");
  await page.locator('.runner [data-act="next"]').click();
  await page.clock.fastForward(4000);
  await app.synced();
  const sets = (await app.db()).freeco_sets;
  expect(sets.some((s) => s.weight === 12.5 && s.round === 1)).toBe(true);
});

test("Pause stops the clock and Resume carries on", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/run/6.2");
  await page.clock.fastForward(5000);
  await page.clock.fastForward(60000);
  const before = await page.locator("[data-clock]").first().textContent();
  await page.locator('[data-act="pause"]').click();
  await expect(page.locator(".pause-screen")).toBeVisible();
  await page.clock.fastForward(120000);
  await page.locator(".pause-screen").getByRole("button", { name: "Resume", exact: true }).click();
  await expect(page.locator(".pause-screen")).toHaveCount(0);
  const after = await page.locator("[data-clock]").first().textContent();
  const secs = (t) => t.split(":").reduce((a, x) => a * 60 + Number(x), 0);
  expect(secs(after) - secs(before)).toBeLessThan(10);            // the two paused minutes don't count
});
