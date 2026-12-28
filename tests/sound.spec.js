// The sound cues (Javier, 28 Dec 2026: "during Tabata not all sound cues work").
const { test, expect } = require("./support/app");

test("a Tabata plays every cue: go at each work start, a rest cue at each rest, beeps and a halfway chime", async ({ app, page }) => {
  await page.clock.install();
  await app.open("#/run/0.1");                         // the session with a Tabata as its last block
  await page.clock.fastForward(5000);
  // Jump to the Tabata's ready screen.
  await page.evaluate(() => {
    const st = Runner.current();
    st.i = st.steps.findIndex((s) => s.kind === "tabata");
    localStorage.setItem("freeco.session", JSON.stringify(st));
  });
  await app.go("#/run/0.1?resume=1");                  // the runner picks the saved session up there
  await page.locator("#tstart").click();
  await page.evaluate(() => { window.__cues.length = 0; });
  // 3·2·1·Go, then 8 × 20 s work with 7 × 10 s rests between, a second at a time.
  for (let i = 0; i < 245; i++) await page.clock.runFor(1000);

  const cues = await app.cues();
  const count = (name) => cues.filter((c) => c === name).length;
  expect(count("midway"), "a chime halfway through each of the 8 work intervals").toBe(8);
  expect(count("rest"), "a rest cue as each of the 7 rests starts").toBe(7);
  // Work starts 2–6 get go; 7 gets go + 2 bells; 8 gets go + 3 bells. (Work 1 follows the count-in's own Go.)
  expect(count("go")).toBe(5);
  expect(cues).toContain("bells2");
  expect(cues).toContain("bells3");
  expect(cues.indexOf("bells2")).toBeLessThan(cues.indexOf("bells3"));
  expect(count("count"), "3-2-1 at the end of all 15 intervals").toBe(45);
  // It ended and moved on to the session's end screen.
  expect(await page.evaluate(() => { const s = Runner.current(); return s.steps[s.i].kind; })).toBe("done");
});

test("every cue is loud enough on a phone speaker", async ({ app, page }) => {
  await app.open("#/");
  // Render each cue through the app's own chain (level 0.8, low-pass 3 kHz) and then a
  // rough small-speaker filter (two high-passes at 700 Hz); measure the loudest 100 ms.
  const levels = await page.evaluate(async () => {
    async function level(tones) {
      const sr = 44100, c = new OfflineAudioContext(1, sr * 2, sr);
      const master = c.createGain(); master.gain.value = 0.8;
      const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3000; lp.Q.value = 0.7;
      const h1 = c.createBiquadFilter(); h1.type = "highpass"; h1.frequency.value = 700; h1.Q.value = 0.7;
      const h2 = c.createBiquadFilter(); h2.type = "highpass"; h2.frequency.value = 700; h2.Q.value = 0.7;
      master.connect(lp).connect(h1).connect(h2).connect(c.destination);
      tones.forEach(([f, s, g, type, after]) => {
        const t = 0.05 + after, o = c.createOscillator(), gn = c.createGain();
        o.type = type; o.frequency.setValueAtTime(f, t);
        gn.gain.setValueAtTime(0.0001, t); gn.gain.exponentialRampToValueAtTime(g, t + 0.01); gn.gain.exponentialRampToValueAtTime(0.0001, t + s);
        o.connect(gn).connect(master); o.start(t); o.stop(t + s + 0.02);
      });
      const d = (await c.startRendering()).getChannelData(0), w = Math.round(sr * 0.1);
      let best = 0, acc = 0;
      for (let i = 0; i < d.length; i++) { acc += d[i] * d[i]; if (i >= w) { acc -= d[i - w] * d[i - w]; if (acc > best) best = acc; } }
      return 20 * Math.log10(Math.sqrt(best / w) + 1e-9);
    }
    const out = {};
    for (const name of ["go", "count", "rest", "halfway", "midway", "tenLeft", "bell", "done"]) out[name] = await level(Sound.CUES[name]);
    return out;
  });
  // No working cue may be more than 6 dB below "go": the old rest tone was over 20 dB below.
  for (const name of Object.keys(levels)) {
    expect(levels[name], name + " is " + levels[name].toFixed(1) + " dB, go is " + levels.go.toFixed(1) + " dB").toBeGreaterThan(levels.go - 6);
  }
});
