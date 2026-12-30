// Automated accessibility checks (axe) on the main screens, in both themes.
const { test, expect, weekStart, finishedWorkout, USER, FRIEND } = require("./support/app");
const { AxeBuilder } = require("@axe-core/playwright");

const SCREENS = ["#/", "#/view/6.2", "#/cardio", "#/view/cardio-zidane", "#/history", "#/plan", "#/plan/edit", "#/social"];

for (const theme of ["dark", "light"]) {
  test("no accessibility violations, " + theme + " theme @desktop", async ({ app, page }) => {
    await page.addInitScript((t) => { try { localStorage.setItem("freeco.theme", t); } catch (e) {} }, theme);
    // Social has a friend's post with a reaction and a comment on it.
    const theirs = finishedWorkout("6.1", weekStart(0), { row: { user_id: FRIEND.id } }), key = "w:" + theirs.id, now = new Date().toISOString();
    await app.open("#/", { seed: {
      freeco_workouts: [finishedWorkout("6.1", weekStart(0)), finishedWorkout("cardio-zidane", weekStart(0)), theirs],
      freeco_reactions: [{ id: "r1", item_key: key, item_owner: FRIEND.id, user_id: USER.id, emoji: "👏", created_at: now }],
      freeco_comments: [{ id: "c1", item_key: key, item_owner: FRIEND.id, user_id: USER.id, body: "Nice one", created_at: now }],
    } });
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

// Inside a session: a round with its weight field open and a timed hold on a
// picture, a rest (the blue screen) and the hold timer.
for (const theme of ["dark", "light"]) {
  test("no accessibility violations inside a session, " + theme + " theme", async ({ app, page }) => {
    await page.addInitScript((t) => { try { localStorage.setItem("freeco.theme", t); } catch (e) {} }, theme);
    await page.clock.install();
    await app.open("#/run/6.2");
    await page.clock.fastForward(5000);
    const found = [];
    const check = async (name) => {
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      r.violations.forEach((v) => found.push(name + " · " + v.id + " · " + v.nodes.length + "× · " + v.nodes[0].target.join(" ")));
    };
    const jump = async (pick) => {
      await page.evaluate((src) => {
        const st = Runner.current(); st.i = st.steps.findIndex(new Function("s", "return " + src));
        localStorage.setItem("freeco.session", JSON.stringify(st));
      }, pick);
      await app.go("#/run/6.2?resume=1");
      for (let i = 0; i < 3; i++) await page.clock.runFor(1000);
      await page.waitForTimeout(450);                      // the screen's arrival has finished
    };
    await jump('s.kind === "round" && s.block === "B" && s.round === 3');   // a last round, with a hold
    await check("last round");
    await jump('s.kind === "round" && s.block === "E" && s.round === 2');
    await page.locator("[data-logtoggle]").first().click();
    await page.locator("[data-w]").first().fill("60");
    await check("round, weight open");
    await jump('s.kind === "rest" && s.block === "E"');
    await check("rest");
    await jump('s.kind === "round" && s.block === "B" && s.round === 1');
    await page.locator("[data-hold]").first().click();
    for (let i = 0; i < 6; i++) await page.clock.runFor(1000);
    await page.waitForTimeout(450);
    await check("hold timer");
    // The pause screen, over a round.
    await page.locator(".hold-screen [data-h='stop']").click();
    await page.waitForTimeout(450);
    await page.locator(".btn--pause").click();
    await page.waitForTimeout(450);
    await check("pause");
    expect(found, found.join("\n")).toEqual([]);
  });
}
