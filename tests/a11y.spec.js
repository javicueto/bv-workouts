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

// A cardio part before it starts and Sound check, in both themes.
for (const theme of ["dark", "light"]) {
  test("no accessibility violations on a cardio part's ready screen and Sound check, " + theme + " theme", async ({ app, page }) => {
    await page.addInitScript((t) => { try { localStorage.setItem("freeco.theme", t); } catch (e) {} }, theme);
    await page.clock.install();
    await app.open("#/run/cardio-puyol");
    await page.clock.fastForward(5000);
    await page.evaluate(() => {
      const st = Runner.current(); st.i = st.steps.findIndex((x) => x.kind === "intervals" && x.block === "B");
      localStorage.setItem("freeco.session", JSON.stringify(st));
    });
    await app.go("#/run/cardio-puyol?resume=1");
    for (let i = 0; i < 3; i++) await page.clock.runFor(1000);
    await page.waitForTimeout(450);
    const found = [];
    for (const name of ["cardio ready", "sound check"]) {
      if (name === "sound check") { await app.go("#/soundcheck"); await page.clock.runFor(1000); await page.waitForTimeout(450); }
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      r.violations.forEach((v) => found.push(name + " · " + v.id + " · " + v.nodes.length + "× · " + v.nodes[0].target.join(" ")));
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
      await app.go("#/"); await app.go("#/run/6.2?resume=1");   // away and back: the same address twice does not redraw
      for (let i = 0; i < 3; i++) await page.clock.runFor(1000);
      await page.waitForTimeout(450);                      // the screen's arrival has finished
      expect(await page.evaluate((src) => new Function("s", "return " + src)(Runner.current().steps[Runner.current().i]), pick)).toBe(true);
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
    // The end of the session, then the celebration over Home.
    await page.locator(".pause-screen").getByRole("button", { name: "Resume", exact: true }).click();
    await page.clock.runFor(1000);                         // the pause layer leaves on the app's own clock
    await jump('s.kind === "done"');
    await check("session complete");
    await page.locator('[data-act="finish"]').click();
    for (let i = 0; i < 4; i++) await page.clock.runFor(1000);
    await page.waitForTimeout(450);
    await check("celebration");
    expect(found, found.join("\n")).toEqual([]);
  });
}
