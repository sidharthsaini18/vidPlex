import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = process.env.SMOKE_BASE || "http://localhost:5014";
const VIDEO = process.env.SMOKE_VIDEO || "https://www.youtube.com/watch?v=jNQXAC9IVRw";

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
const page = await context.newPage();

const apiCalls = [];
const consoleErrors = [];
page.on("request", (request) => {
  if (request.url().includes("/api/")) apiCalls.push(`${request.method()} ${request.url()}`);
});
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));

try {
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60_000 });

  await page.getByLabel("Video URL").fill(VIDEO);
  await page.getByRole("button", { name: /fetch video/i }).click();

  await page.getByText("Link verified").first().waitFor({ timeout: 60_000 });
  const title = await page.locator("h3").first().innerText();
  const badge = await page.getByText(/Browser source|Proxy source/).first().innerText();
  console.log(`preview: ${title} | ${badge}`);

  await page.getByRole("button", { name: /start download/i }).click();

  const downloadPromise = page.waitForEvent("download", { timeout: 240_000 });
  const download = await downloadPromise;
  const target = path.join(process.env.TEMP || ".", `vidplex-${Date.now()}.bin`);
  await download.saveAs(target);
  const bytes = fs.statSync(target).size;
  const head = fs.readFileSync(target).subarray(0, 16);
  const magic = head.subarray(4, 8).toString("latin1");

  const completed = await page.getByText(/saved to your device/).first().innerText().catch(() => "");

  console.log(
    JSON.stringify(
      {
        ok: magic === "ftyp" && bytes > 100_000,
        title,
        badge,
        filename: download.suggestedFilename(),
        savedBytes: bytes,
        magic,
        completedLine: completed,
        apiCalls,
        consoleErrors,
      },
      null,
      2
    )
  );
  fs.unlinkSync(target);
} catch (error) {
  console.error("UI smoke failed:", error.message);
  console.error("apiCalls:", apiCalls);
  console.error("consoleErrors:", consoleErrors.slice(-10));
  process.exitCode = 1;
} finally {
  await browser.close();
}
