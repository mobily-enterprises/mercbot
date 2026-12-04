import assert from "node:assert/strict";
import test from "node:test";
import { clickDirectly } from "../../packages/computer/src/server/webPage.js";

// A click Stagehand sent that changed nothing is tried once more on the element itself (computerManager.js actOnPage):
// the element Stagehand picks for the instruction, by its XPath, clicked in the page.

/** A page that clicks whatever its XPath names, recording the XPath it was given. */
function pageClicking(found) {
  const asked = [];
  return {
    asked,
    evaluate: async (_inPage, xpath) => {
      asked.push(xpath);
      return found;
    }
  };
}

test("the element Stagehand picks for a click is clicked in the page by its XPath", async () => {
  const stagehand = { observe: async () => ({ data: [{ description: "no selector" }, { selector: "xpath=/html/body/button[2]" }] }) };
  const page = pageClicking(true);
  assert.equal(await clickDirectly(stagehand, page, "click Add to cart"), true);
  assert.deepEqual(page.asked, ["/html/body/button[2]"]);
});

test("a click whose element Stagehand doesn't find, or the page no longer has, clicks nothing", async () => {
  const nothing = pageClicking(true);
  assert.equal(await clickDirectly({ observe: async () => ({ data: [{ description: "no selector" }] }) }, nothing, "click Buy"), false);
  assert.deepEqual(nothing.asked, [], "the page isn't asked at all");
  const gone = pageClicking(false);
  assert.equal(await clickDirectly({ observe: async () => ({ data: [{ selector: "xpath=//a" }] }) }, gone, "click Buy"), false);
  assert.deepEqual(gone.asked, ["//a"]);
});
