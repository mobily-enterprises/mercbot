import assert from "node:assert/strict";
import test from "node:test";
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
