// The one clock behind every timed step: it survives leaving the app, and
// every timed step has the same controls (28 Dec 2026).
const { test, expect } = require("./support/app");

async function jumpTo(app, page, key, find) {
  await page.clock.install();
  await app.open("#/run/" + key);
  await page.clock.fastForward(5000);
  await page.evaluate((f) => {
    const st = Runner.current();
    st.i = st.steps.findIndex(new Function("s", "return " + f));
    localStorage.setItem("freeco.session", JSON.stringify(st));
  }, find);
  await app.go("#/run/" + key + "?resume=1");
}

test("a Tabata left with Pause comes back in the same interval, with the same time left", async ({ app, page }) => {
  await jumpTo(app, page, "0.1", 's.kind === "tabata"');
  await page.locator("#tstart").click();
  await page.clock.fastForward(5000);                                 // 3 · 2 · 1 · Go!
  for (let i = 0; i < 37; i++) await page.clock.runFor(1000);         // work 1, rest 1, 7 s into work 2
  await expect(page.locator("#cy")).toContainText("Cycle 2 of 8");
  const before = Number(await page.locator("#t").textContent());
  await page.locator('[data-act="pause"]').click();
  await page.getByRole("button", { name: "Go home, resume later" }).click();
  await page.clock.fastForward(10 * 60000);                           // ten minutes away
  await page.locator("#resume-go").click();
  await expect(page.locator("#cy")).toContainText("Cycle 2 of 8");
  const after = Number(await page.locator("#t").textContent());
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
});

test("a cardio part left without pausing has kept its clock running", async ({ app, page }) => {
  await jumpTo(app, page, "cardio-zidane", 's.kind === "intervals" && s.format === "amrap"');
  await page.locator("#ivstart").click();
  await page.clock.fastForward(5000);
  for (let i = 0; i < 5; i++) await page.clock.runFor(60000);         // 5 minutes in
  await app.go("#/history");                                          // the screen is left, no Pause
  await page.clock.fastForward(3 * 60000);                            // three more minutes pass
  await app.go("#/run/cardio-zidane?resume=1");
  // Back in the running part, no Start button, about 22 of 30 minutes left.
  await expect(page.locator("#ivstart")).toHaveCount(0);
  const [m] = (await page.locator("#t").textContent()).split(":").map(Number);
  expect(m).toBeGreaterThanOrEqual(21);
  expect(m).toBeLessThanOrEqual(22);
  // The header agrees with the ring: about 22 min of the WOD plus what follows it, not the full 30.
  await page.clock.runFor(1500);
  const leftNow = Number((await page.locator("[data-left]").textContent()).match(/about (\d+) min/)[1]);
  const after = await page.evaluate(() => { const st = Runner.current(); return st.steps.slice(st.i + 1).reduce((n, x) => n + (x.seconds || 0), 0) / 60; });
  expect(Math.abs(leftNow - (22 + after))).toBeLessThanOrEqual(2);
});

test("a rest inside a cardio part can be skipped or stretched, and gets the same cues as any rest", async ({ app, page }) => {
  await jumpTo(app, page, "cardio-puyol", 's.kind === "intervals" && s.format === "amrap"');
  await page.locator("#ivstart").click();
  await page.clock.fastForward(5000);
  for (let i = 0; i < 242; i++) await page.clock.runFor(1000);        // set 1 (4 min) is over: resting
  await expect(page.locator("body")).toHaveClass(/is-resting/);
  const secs = async () => (await page.locator("#t").textContent()).split(":").reduce((a, x) => a * 60 + Number(x), 0);
  const before = await secs();
  await page.locator("#ivrestmore").click();
  await page.clock.runFor(1000);                                      // the clock repaints on its next tick
  expect((await secs()) - before).toBeGreaterThanOrEqual(28);
  await page.evaluate(() => { window.__cues.length = 0; });
  for (let i = 0; i < 80; i++) await page.clock.runFor(1000);
  expect(await app.cues()).toContain("halfway");                      // half the rest gone, as on a rounds rest
  await page.locator("#ivrestskip").click();
  await expect(page.locator("body")).not.toHaveClass(/is-resting/);   // straight into set 2
});

test("a Tabata's ready screen has a way back", async ({ app, page }) => {
  await jumpTo(app, page, "0.1", 's.kind === "tabata"');
  const at = await page.evaluate(() => Runner.current().i);
  await page.locator('.runner [data-act="back"]').click();
  await page.clock.fastForward(1000);
  expect(await page.evaluate(() => Runner.current().i)).toBeLessThan(at);
});
