// End-to-end tests: WebdriverIO drives the real debug app (built with `pnpm build:e2e`) through the
// WebDriver server embedded in it. Native dialogs are mocked; the commands and FFmpeg are real.
import path from "node:path";

const binary = path.resolve(
  import.meta.dirname,
  "target",
  "debug",
  process.platform === "win32" ? "desktop-toolkits.exe" : "desktop-toolkits",
);

export const config: WebdriverIO.Config = {
  runner: "local",
  specs: ["./e2e/specs/**/*.spec.ts"],
  maxInstances: 1,
  services: ["@wdio/tauri-service"],
  capabilities: [
    {
      browserName: "tauri",
      "tauri:options": { application: binary },
    } as WebdriverIO.Capabilities,
  ],
  logLevel: "warn",
  outputDir: "./e2e/logs",
  waitforTimeout: 10_000,
  connectionRetryTimeout: 90_000,
  connectionRetryCount: 3,
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: { ui: "bdd", timeout: 120_000 },
  async afterTest(test, _context, { passed }) {
    if (!passed) {
      const name = test.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
      await browser.saveScreenshot(path.join("e2e", "logs", `${name}.png`));
    }
  },
};
