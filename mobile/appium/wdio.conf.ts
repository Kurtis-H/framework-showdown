import { dirname, resolve } from "node:path";

const junitFile = resolve(process.env.JUNIT_FILE ?? "results/junit.xml");

export const config: WebdriverIO.Config = {
  runner: "local",
  tsConfigPath: "./tsconfig.json",
  specs: ["./test/plan.e2e.ts"],
  maxInstances: 1,
  capabilities: [
    {
      platformName: "Android",
      "appium:automationName": "UiAutomator2",
      "appium:deviceName": "emulator-5554",
      "appium:app": resolve(process.env.APK ?? "../../app-profile.apk"),
      "appium:appPackage": "dev.kurtish.booking_mobile",
      "appium:appActivity": ".MainActivity",
      "appium:newCommandTimeout": 240,
      "appium:autoGrantPermissions": true,
      // Don't wait for the app to go "idle" before every command. Flutter apps
      // often never do, and on a Pixel 6 screen UiAutomator2 timed out finding
      // the window at all. Every step already waits for the element it needs.
      "appium:waitForIdleTimeout": 0,
    },
  ],
  // Starts the Appium server from this package's own node_modules.
  services: [["appium", { command: "appium", args: { relaxedSecurity: true } }]],
  logLevel: "warn",
  waitforTimeout: 20_000,
  connectionRetryTimeout: 180_000,
  connectionRetryCount: 1,
  framework: "mocha",
  // Compared run for run with the other frameworks: no retries.
  mochaOpts: { timeout: 180_000, retries: 0 },
  // When a scenario fails, record what the device showed at that moment: the
  // app in front, its screen's labels, and a screenshot in results/. (After
  // the run is too late: ending the session closes the app.)
  afterTest: async (test, _context, { passed }) => {
    if (passed) return;
    const where = await Promise.all([
      driver.getCurrentPackage().catch(() => "?"),
      driver.getCurrentActivity().catch(() => "?"),
    ]);
    const source = await driver.getPageSource().catch(() => "");
    const labels = [...source.matchAll(/(?:content-desc|text)="([^"]+)"/g)].map((m) => m[1]).slice(0, 25);
    console.log(`diag: at failure of "${test.title}": app ${where.join("/")}, on screen: ${labels.join("|")}`);
    const shot = resolve(dirname(junitFile), `failure-${test.title.split(" ")[0]}-${Date.now()}.png`);
    await driver.saveScreenshot(shot).catch(() => undefined);
  },
  reporters: [
    "spec",
    ["junit", { outputDir: dirname(junitFile), outputFileFormat: () => junitFile.split("/").pop()! }],
  ],
};
