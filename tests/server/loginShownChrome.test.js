import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test, { after } from "node:test";
import { chromium } from "@playwright/test";
import puppeteer from "puppeteer-core";
import { loginShown } from "../../packages/computer/src/server/webPage.js";

// What a page shows of a sign-in (webPage.js loginShown, bug 60), worked out in a real Chromium: a shown password
// field, a shown one-time-code field, and a sign-in error (a field marked invalid, or an alert saying it's wrong). Each
// page is the test's own HTML; nothing loads from outside this machine (no name resolves).

const CHROMIUM = chromium.executablePath();
const skip = existsSync(CHROMIUM) ? false : "Playwright's Chromium isn't installed (npx playwright install chromium): covered by npm test on a machine with it (README, Toolbox tests)";

// One headless Chromium for the file; each test reads a page of its own.
const browser = skip ? null : await puppeteer.launch({
  executablePath: CHROMIUM,
  headless: true,
  args: ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND"],
  defaultViewport: { width: 800, height: 600 }
});
after(() => browser?.close());

/** What `loginShown` says of a page holding `html`. */
async function shownOn(context, html) {
  const page = await browser.newPage();
  context.after(() => page.close());
  await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
  return loginShown(page);
}

test("a sign-in form shows its password field", { skip }, async (context) => {
  const form = '<form><input type="email" autocomplete="username"><input type="password"><button>Sign in</button></form>';
  assert.deepEqual(await shownOn(context, form), { password: true, code: false, refused: false });
});

test("a page after signing in, with a hidden password field left in it, shows none", { skip }, async (context) => {
  const home = '<h1>Your account</h1><p>Welcome back.</p><input type="password" style="display:none">';
  assert.deepEqual(await shownOn(context, home), { password: false, code: false, refused: false });
});

test("a page asking for a one-time code shows its code field", { skip }, async (context) => {
  assert.deepEqual(await shownOn(context, '<label>Code <input autocomplete="one-time-code"></label>'), { password: false, code: true, refused: false });
});

test("a sign-in the site refused shows its error, by an alert's words or a field marked invalid", { skip }, async (context) => {
  const alert = '<div role="alert">Incorrect email or password.</div><input type="password">';
  assert.deepEqual(await shownOn(context, alert), { password: true, code: false, refused: true });
  const invalid = '<input type="email" aria-invalid="true" value="pat@example.com">';
  assert.deepEqual(await shownOn(context, invalid), { password: false, code: false, refused: true });
});

test("an alert that isn't a sign-in error shows no error", { skip }, async (context) => {
  assert.deepEqual(await shownOn(context, '<div role="alert">Welcome back, Pat.</div>'), { password: false, code: false, refused: false });
});
