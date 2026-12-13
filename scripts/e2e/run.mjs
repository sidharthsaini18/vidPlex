import { chromium } from "playwright-core";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const URL = process.env.E2E_URL || "http://localhost:5174/scripts/e2e/index.html";

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const logs = [];
page.on("console", (message) => logs.push(`${message.type()}: ${message.text()}`));
page.on("pageerror", (error) => logs.push(`pageerror: ${error.message}`));

try {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(() => window.__clientTest?.done === true, undefined, {
    timeout: 240_000,
  });
  const probe = await page.evaluate(() => window.__clientTest);
  console.log(JSON.stringify({ probe, console: logs.slice(-12) }, null, 2));
  if (probe.error) process.exitCode = 1;
} catch (error) {
  console.error("E2E failed:", error.message);
  console.error(logs.slice(-20).join("\n"));
  process.exitCode = 1;
} finally {
  await browser.close();
}
