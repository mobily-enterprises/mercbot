import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test, { after } from "node:test";
import { chromium } from "@playwright/test";
import puppeteer from "puppeteer-core";
import { covering } from "../../packages/computer/src/server/webPage.js";

// What covers a page the bot reads (webPage.js covering), worked out in a real Chromium: a dialog, or a fixed or sticky
// overlay over at least a quarter of the screen, at the middle of the screen or around it, told by its own words, by
// the host of a frame it holds, or as something without text. Each page is the test's own HTML; nothing loads from
// outside this machine (no name resolves).

const CHROMIUM = chromium.executablePath();
const skip = existsSync(CHROMIUM) ? false : "Playwright's Chromium isn't installed (npx playwright install chromium): covered by npm test on a machine with it (README, Toolbox tests)";

// One headless Chromium for the file, its screen 800 by 600; each test reads a page of its own.
const browser = skip ? null : await puppeteer.launch({
  executablePath: CHROMIUM,
  headless: true,
  args: ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND"],
  defaultViewport: { width: 800, height: 600 }
});
after(() => browser?.close());

/** What `covering` says of a page holding `html`. */
async function coveringOf(context, html) {
  const page = await browser.newPage();
  context.after(() => page.close());
  await page.setContent(`<!doctype html><html><body style="margin:0"><main><h1>The shop</h1><p>Prices and products.</p></main>${html}</body></html>`);
  return covering(page);
}

test("a cookie banner over the middle of the screen is told by its own words", { skip }, async (context) => {
  const banner = '<div style="position:fixed;inset:0;background:rgba(0,0,0,.5)"><div><p>We use   cookies.</p><button>Accept all</button></div></div>';
  assert.equal(await coveringOf(context, banner), "We use cookies. Accept all");
});

test("a fixed bar over a tenth of the screen covers nothing", { skip }, async (context) => {
  const bar = '<div style="position:fixed;left:0;right:0;top:45%;height:10%;background:#eee">Free delivery this week</div>';
  assert.equal(await coveringOf(context, bar), "");
});

test("a dialog the page opened is told by its own words", { skip }, async (context) => {
  const dialog = '<dialog id="news"><p>Sign up for our newsletter</p></dialog><script>document.getElementById("news").showModal()</script>';
  assert.equal(await coveringOf(context, dialog), "Sign up for our newsletter");
});

test("a dialog holding only a frame is told by the frame's host", { skip }, async (context) => {
  const consent = '<div role="dialog" style="position:absolute;inset:0"><iframe src="https://consent.example.net/choices" style="width:100%;height:100%;border:0"></iframe></div>';
  assert.equal(await coveringOf(context, consent), "a frame from consent.example.net");
});

test("a frame laid over the whole screen is told by its host", { skip }, async (context) => {
  const frame = '<iframe src="https://ads.example.org/full" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>';
  assert.equal(await coveringOf(context, frame), "a frame from ads.example.org");
});

test("an overlay with no words and no frame is something without text", { skip }, async (context) => {
  const scrim = '<div style="position:fixed;inset:0;background:rgba(0,0,0,.6)"></div>';
  assert.equal(await coveringOf(context, scrim), "something without text");
});
