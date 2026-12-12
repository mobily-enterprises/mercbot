import assert from "node:assert/strict";
import test from "node:test";
import { actOnTabs } from "../../packages/computer/src/server/browserTabs.js";

// The bot's tabs (D-186, browserTabs.js actOnTabs): what it can't do to them is refused with its own status, code and the
// words the bot reads, and nothing changes. The browser is a stand-in for Puppeteer's, its tabs at fixed addresses.

/** A tab as Puppeteer gives one, at `url`; `closed` is told when it's closed. */
function tab(url, closed) {
  return { url: () => url, isClosed: () => false, title: async () => url, close: async () => closed.push(url) };
}

/** An awake computer whose browser has a tab at each of `urls`, the first the bot's. */
function computerWith(urls) {
  const closed = [];
  const pages = urls.map((url) => tab(url, closed));
  const computer = { page: pages[0], pptr: { version: async () => "Chrome", pages: async () => pages, newPage: async () => assert.fail("no tab opens") } };
  const steps = { useTab: async () => assert.fail("no tab is switched to"), read: async () => assert.fail("nothing is read"), changed: () => {} };
  return { computer, steps, closed };
}

test("the only tab open isn't closed: refused as a 409 that says it stays", async () => {
  const { computer, steps, closed } = computerWith(["https://shop.example/cart"]);
  await assert.rejects(actOnTabs(computer, { action: "close", tab: 1 }, steps), {
    statusCode: 409,
    code: "computer_tab_last",
    message: "That's the only tab open: it stays."
  });
  assert.deepEqual(closed, []);
});

test("a tab action that isn't list, switch or close is refused as a 400 that names the three", async () => {
  const { computer, steps, closed } = computerWith(["https://shop.example/cart", "https://shop.example/help"]);
  await assert.rejects(actOnTabs(computer, { action: "move", tab: 2 }, steps), {
    statusCode: 400,
    code: "computer_tab_action_unknown",
    message: "A tab is listed, switched to or closed."
  });
  assert.deepEqual(closed, []);
});

test("a tab number the browser doesn't have is refused as a 400 that says how many are open", async () => {
  const { computer, steps, closed } = computerWith(["https://shop.example/cart", "https://shop.example/help"]);
  await assert.rejects(actOnTabs(computer, { action: "close", tab: 9 }, steps), {
    statusCode: 400,
    code: "computer_tab_unknown",
    message: "There's no tab 9: the browser has 2 open."
  });
  assert.deepEqual(closed, []);
});
