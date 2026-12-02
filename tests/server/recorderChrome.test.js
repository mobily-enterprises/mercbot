import assert from "node:assert/strict";
import test from "node:test";
import { RECORDER_WORLD } from "../../packages/computer/src/server/recorder.js";
import { BOT, missing, servers, standInSite } from "../support/chromeComputers.mjs";

// Teaching with a real Chromium (recorder.js): what the person types on the bot's computer is recorded as they type it,
// but never a password's value or a card's, which the recording holds as "(hidden)".

test("what the person types while teaching is recorded, but never a password's or a card's value", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server, person } = await servers(context);
  const computer = server("first");
  await computer.browse(BOT, `${site}/login`);
  await computer.startRecording(BOT);
  const own = await person();
  const page = (await own.pages()).find((tab) => tab.url() === `${site}/login`);
  for (const [field, value] of [["Email", "ada@example.com"], ["Password", "correct horse"], ["Card number", "4242 4242 4242 4242"]]) {
    await page.type(`[aria-label="${field}"]`, value);
    await page.keyboard.press("Tab");
  }
  await page.click('[aria-label="Sign in"]');
  const recorded = computer.stopRecording(BOT);

  const url = `${site}/login`;
  const field = (label, value) => ({ type: "input", tag: "input", role: "", label, href: "", value, url });
  assert.deepEqual(recorded.events.map(({ at: _at, ...event }) => event), [
    { type: "page", url },
    field("Email", "ada@example.com"),
    field("Password", "(hidden)"),
    field("Card number", "(hidden)"),
    { type: "click", tag: "button", role: "", label: "Sign in", href: "", url }
  ]);
});

// A page's own script runs beside the recorder's: what it calls or fakes is never a step the person took.
test("a page's own script can't add steps to what the person teaches", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server, person } = await servers(context);
  const computer = server("first");
  await computer.browse(BOT, `${site}/login`);
  await computer.startRecording(BOT);
  const own = await person();
  const page = (await own.pages()).find((tab) => tab.url() === `${site}/login`);
  // The page reaches for the recorder, then clicks and changes things itself.
  const reached = await page.evaluate(() => {
    const found = typeof window.__mercbotRecord;
    try {
      window.__mercbotRecord({ type: "click", tag: "button", role: "", label: "Pay now", href: "" });
    } catch {
      // No recorder in the page's own world.
    }
    document.querySelector('[aria-label="Email"]').value = "forged@example.com";
    document.querySelector('[aria-label="Email"]').dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector('[aria-label="Sign in"]').click();
    return found;
  });
  await page.click('[aria-label="Sign in"]');
  const recorded = computer.stopRecording(BOT);

  const url = `${site}/login`;
  assert.equal(reached, "undefined");
  assert.deepEqual(recorded.events.map(({ at: _at, ...event }) => event), [
    { type: "page", url },
    { type: "click", tag: "button", role: "", label: "Sign in", href: "", url }
  ]);
});

test("a step from the recorder's own world keeps only its known fields, each clipped, and an unknown kind is dropped", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server, person } = await servers(context);
  const computer = server("first");
  await computer.browse(BOT, `${site}/login`);
  await computer.startRecording(BOT);
  const own = await person();
  const page = (await own.pages()).find((tab) => tab.url() === `${site}/login`);
  const cdp = await page.createCDPSession();
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: RECORDER_WORLD });
  const steps = [
    "not a step",
    JSON.stringify({ type: "wipe", label: "Everything" }),
    JSON.stringify({ type: "click", tag: "b".repeat(100), label: "L".repeat(500), href: "h".repeat(1000), url: "https://elsewhere.example", extra: "x" }),
    JSON.stringify({ type: "input", tag: "input", role: 7, label: "Notes", value: "v".repeat(1000) })
  ];
  const { exceptionDetails } = await cdp.send("Runtime.evaluate", {
    contextId: executionContextId,
    expression: `${JSON.stringify(steps)}.forEach((step) => __mercbotRecord(step))`
  });
  await page.click('[aria-label="Sign in"]');
  const recorded = computer.stopRecording(BOT);

  const url = `${site}/login`;
  assert.equal(exceptionDetails, undefined);
  assert.deepEqual(recorded.events.map(({ at: _at, ...event }) => event), [
    { type: "page", url },
    { type: "click", tag: "b".repeat(20), role: "", label: "L".repeat(80), href: "h".repeat(300), url },
    { type: "input", tag: "input", role: "", label: "Notes", href: "", value: "v".repeat(200), url },
    { type: "click", tag: "button", role: "", label: "Sign in", href: "", url }
  ]);
});
