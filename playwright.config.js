// Browser tests of Cokiletics (tests/). They run the real app from this folder
// against a stand-in server kept in the page (tests/support/fake-supabase.js):
// no password, no network, nothing written to real data.
//   npm test            everything: the two Node tests, the CSS check, the screens
//   npm run test:screens   the browser tests only
const { defineConfig, devices } = require("@playwright/test");

const PORT = 8799;
module.exports = defineConfig({
  testDir: "tests",
  timeout: 30000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://localhost:" + PORT + "/freecokiletics/",
    serviceWorkers: "block",          // the cache would serve one test's files to the next
    trace: "retain-on-failure",
  },
  projects: [
    // The app is used on a phone; desktop is the secondary size.
    { name: "phone", use: { browserName: "chromium", viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
    { name: "desktop", use: { browserName: "chromium", viewport: { width: 1280, height: 800 } }, grep: /@desktop/ },
  ],
  webServer: {
    command: "python3 -m http.server " + PORT,
    port: PORT,
    reuseExistingServer: !process.env.CI,
    stdout: "ignore", stderr: "ignore",
  },
});
