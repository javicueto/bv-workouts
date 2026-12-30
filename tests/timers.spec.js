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
  // The header agrees with the timer: about 22 min of the WOD plus what follows it, not the full 30.
  await page.clock.runFor(1500);
  const leftNow = Number((await page.locator("[data-left]").textContent()).match(/(\d+) min/)[1]);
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

// What the EYES get at a clock's three moments, the same on every timer
// (ui.js timerCue; Javier, 30 Dec 2026).
async function ringState(page) {
  return page.evaluate(() => {
    const num = document.querySelector('.runner [role="timer"].timerface__num, .hold-screen [role="timer"]');
    const ring = num.closest(".timerface"), mark = ring.querySelector(".timerface__mark");
    return {
      left: num.textContent.split(":").reduce((a, x) => a * 60 + Number(x), 0),
      halfway: !!mark && getComputedStyle(mark).opacity === "1",
      thick: ring.querySelector(".timerface__bar").getBoundingClientRect().height > 8,
      bumped: num.classList.contains("m-bump"), ringBumped: ring.classList.contains("m-bump"),
    };
  });
}
async function watch(page, seconds) {
  // The test's clock is stepped by hand, so a fade would be read half way
  // through: without transitions the computed values are what the eye ends on.
  await page.addStyleTag({ content: ".timerface__mark, .timerface__bar, .timerface .arc { transition: none !important; }" });
  // Looked at five times a second: a settle lasts 700 ms and must not be missed.
  const seen = [];
  for (let i = 0; i < seconds * 5; i++) {
    await page.clock.runFor(200);
    const s = await ringState(page).catch(() => null);
    if (!s) continue;
    const last = seen[seen.length - 1];
    if (last && last.left === s.left) for (const k of ["halfway", "thick", "bumped", "ringBumped"]) last[k] = last[k] || s[k];
    else seen.push(s);
  }
  return seen;
}
function expectCues(seen, total) {
  const half = Math.round(total / 2), at = (l) => seen.find((s) => s.left === l);
  expect(at(half), "seen at halfway").toBeTruthy();
  expect(at(half).halfway, "says Halfway at the middle").toBe(true);
  expect(at(half).ringBumped, "the ring settles at the middle").toBe(true);
  expect(at(half + 2).halfway, "not before the middle").toBe(false);
  expect(at(10).thick, "thicker bar from 10 sec left").toBe(true);
  if (half > 12) { expect(at(12).thick, "not before 10 sec left").toBe(false); expect(at(10).ringBumped, "the ring settles at 10 sec left").toBe(true); }
  for (const l of [3, 2, 1]) expect(at(l).bumped, "the number settles at " + l).toBe(true);
}

test("a rest shows halfway, 10 sec left and 3 · 2 · 1", async ({ app, page }) => {
  await jumpTo(app, page, "6.1", 's.kind === "rest" && s.seconds >= 30');
  await page.locator("#t").waitFor();
  const total = await page.evaluate(() => Runner.current().steps[Runner.current().i].seconds);
  expectCues(await watch(page, total - 1), total);
});

test("the line under the session name is readable on the rest blue", async ({ app, page }) => {
  await jumpTo(app, page, "6.1", 's.kind === "rest" && s.seconds >= 30');
  await page.locator("#t").waitFor();
  const same = await page.evaluate(() => getComputedStyle(document.querySelector(".head-sub")).color === getComputedStyle(document.querySelector(".progress__letters span:not(.now)")).color);
  expect(same, "the rest-mode ink, not the page's dim grey").toBe(true);
});

test("a Tabata interval shows halfway, the last 10 sec and 3 · 2 · 1", async ({ app, page }) => {
  await jumpTo(app, page, "1.2", 's.kind === "tabata"');
  await page.getByRole("button", { name: /start tabata/i }).click();
  await page.clock.fastForward(5000);
  expectCues(await watch(page, 24), 20);
});

test("a cardio part shows halfway, 10 sec left and 3 · 2 · 1", async ({ app, page }) => {
  await jumpTo(app, page, "cardio-puyol", 's.kind === "intervals" && s.format === "amrap"');
  await page.locator("#ivstart").click();
  await page.clock.fastForward(5000);
  expectCues(await watch(page, 244), 240);
});

// Every timer shows the movement it is about (Javier, 30 Dec 2026).
const shown = (page, sel) => page.evaluate((s) => {
  const img = document.querySelector(s);
  if (!img) return false;
  const r = img.getBoundingClientRect();
  return r.width > 40 && r.height > 40 && getComputedStyle(img).display !== "none" && /previews\//.test(img.getAttribute("src"));
}, sel);

test("a rest shows the next round in pictures, also when it is the same round again", async ({ app, page }) => {
  await jumpTo(app, page, "6.1", 's.kind === "rest" && s.seconds >= 30');
  await page.locator("#t").waitFor();
  expect(await shown(page, ".rest__up .thumb img")).toBe(true);
});

test("a Tabata's rest shows the movement coming up", async ({ app, page }) => {
  await jumpTo(app, page, "1.2", 's.kind === "tabata"');
  await page.getByRole("button", { name: /start tabata/i }).click();
  await page.clock.fastForward(5000);
  for (let i = 0; i < 23; i++) await page.clock.runFor(1000);
  await expect(page.locator("body")).toHaveClass(/is-resting/);
  expect(await shown(page, "#gif img")).toBe(true);
  await expect(page.locator("#mv")).toContainText("Next:");
});

test("a rest inside a cardio part shows the movements coming up", async ({ app, page }) => {
  await jumpTo(app, page, "cardio-puyol", 's.kind === "intervals" && s.format === "amrap"');
  await page.locator("#ivstart").click();
  await page.clock.fastForward(5000);
  for (let i = 0; i < 242; i++) await page.clock.runFor(1000);
  await expect(page.locator("body")).toHaveClass(/is-resting/);
  expect(await shown(page, "#ivb .thumb img")).toBe(true);
});

test("the hold timer shows the movement being held", async ({ app, page }) => {
  await jumpTo(app, page, "6.2", 's.kind === "round" && s.items.some((it) => it.target.timed)');
  await page.locator(".btn--hold").first().click();
  await page.locator(".hold-screen").waitFor();
  expect(await shown(page, ".hold-screen__gif")).toBe(true);
});
