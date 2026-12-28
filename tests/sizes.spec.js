// Screen sizes: nothing scrolls sideways at any phone width, and from 375 × 812
// up every session screen shows its main button without scrolling.
const { test, expect, weekStart, finishedWorkout } = require("./support/app");
const path = require("path");

const SCREENS = ["#/", "#/view/6.2", "#/view/cardio-zidane", "#/view/spin-fatburner-45", "#/cardio", "#/history", "#/plan", "#/plan/edit", "#/social"];

for (const width of [320, 375, 414, 768]) {
  test("no screen scrolls sideways at " + width + "px", async ({ app, page }) => {
    await page.setViewportSize({ width, height: 812 });
    await app.open("#/", { seed: { freeco_workouts: [finishedWorkout("6.1", weekStart(0)), finishedWorkout("cardio-zidane", weekStart(0)), finishedWorkout("1.1", weekStart(0))] } });
    for (const hash of SCREENS) {
      await app.go(hash);
      await page.waitForFunction(() => !/Loading…/.test(document.querySelector("#app").textContent));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(over, hash + " is " + over + "px wider than the screen").toBeLessThanOrEqual(0);
    }
  });
}

// Real phones: the narrowest still in use, then three current sizes with their own heights.
for (const [width, height] of [[320, 568], [375, 812], [390, 844], [414, 896]]) {
  test("every session screen fits at " + width + " × " + height + ", every field filled", async ({ app, page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width, height });
    await app.open("#/");
    await page.addScriptTag({ path: path.join(__dirname, "..", "scripts", "sweep_runner.js") });
    const r = await page.evaluate((h) => window.sweepRunner({ fill: "logged", height: h }), height);
    expect(r.screens).toBeGreaterThan(500);
    expect(r.wide, "screens that scroll sideways").toEqual([]);
    expect(r.spill, "corner buttons pushed into the preview").toEqual([]);
    // The main button visible without scrolling is the rule from 375 × 812 up;
    // a 320 px phone is too short for it and only has to not break.
    if (width >= 375) expect(r.tall, "screens whose main button is below the fold").toEqual([]);
  });
}
