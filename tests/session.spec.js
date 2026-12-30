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

test("the header says which part you are on and how long is left, with segments sized by length", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/run/6.2");
  await page.clock.fastForward(5000);
  // The part is a letter under its segment (the count is there for a screen reader); the time left sits under the clock.
  const bar = page.locator(".progress-wrap"), line = page.locator("[data-left]");
  await expect(bar).toContainText("Part 1 of 8");
  await expect(bar.locator(".progress__letters .now")).toHaveText("W");
  await expect(line).toContainText(/\d+ min left/);
  const before = Number((await line.textContent()).match(/(\d+) min/)[1]);
  // Parts differ in length, so their segments differ in width.
  const widths = await page.locator(".progress i").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
  expect(new Set(widths).size).toBeGreaterThan(2);
  // One part later: the next part, and less time left.
  await page.locator('.runner [data-act="next"]').click();
  await page.clock.fastForward(4000);
  await expect(bar).toContainText("Part 2 of 8");
  await expect(bar.locator(".progress__letters .now")).toHaveText("A");
  // Parts behind you are solid, the one you are in is marked.
  expect(await page.locator(".progress i").evaluateAll((els) => els.map((e) => e.className))).toEqual(["done", "now", "", "", "", "", "", ""]);
  const after = Number((await line.textContent()).match(/(\d+) min/)[1]);
  expect(after).toBeLessThan(before);
  if (process.env.SHOTS) await page.screenshot({ path: ".claude/scratch/progress-round.png" });
});

test("the time left counts down through a long timed part", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/run/cardio-zidane");
  await page.clock.fastForward(5000);
  // Jump to the WOD (a 30 min AMRAP) and start it.
  await page.evaluate(() => {
    const st = Runner.current();
    st.i = st.steps.findIndex((s) => s.kind === "intervals" && s.format === "amrap");
    localStorage.setItem("freeco.session", JSON.stringify(st));
  });
  await app.go("#/run/cardio-zidane?resume=1");
  await page.locator("#ivstart").click();
  await page.clock.fastForward(5000);                       // its own 3 · 2 · 1
  const left = async () => Number((await page.locator("[data-left]").textContent()).match(/(\d+) min/)[1]);
  await page.clock.runFor(2000);
  const before = await left();
  for (let i = 0; i < 10; i++) await page.clock.runFor(60000);   // ten minutes in
  expect(before - (await left())).toBeGreaterThanOrEqual(9);
});
