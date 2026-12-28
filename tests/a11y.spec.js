// Automated accessibility checks (axe) on the main screens, in both themes.
const { test, expect, weekStart, finishedWorkout } = require("./support/app");
const { AxeBuilder } = require("@axe-core/playwright");

const SCREENS = ["#/", "#/view/6.2", "#/cardio", "#/view/cardio-zidane", "#/history", "#/plan", "#/plan/edit"];

for (const theme of ["dark", "light"]) {
  test("no accessibility violations, " + theme + " theme @desktop", async ({ app, page }) => {
    await page.addInitScript((t) => { try { localStorage.setItem("freeco.theme", t); } catch (e) {} }, theme);
    await app.open("#/", { seed: { freeco_workouts: [finishedWorkout("6.1", weekStart(0)), finishedWorkout("cardio-zidane", weekStart(0))] } });
    const found = [];
    for (const hash of SCREENS) {
      await app.go(hash);
      await page.waitForFunction(() => !/Loading…/.test(document.querySelector("#app").textContent));
      await page.waitForTimeout(450);                       // the screen's arrival has finished
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      r.violations.forEach((v) => found.push(hash + " · " + v.id + " · " + v.nodes.length + "× · " + v.nodes[0].target.join(" ")));
    }
    expect(found, found.join("\n")).toEqual([]);
  });
}
