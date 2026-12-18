import assert from "node:assert/strict";
import test from "node:test";
import { clickDirectly } from "../../packages/computer/src/server/webPage.js";

// A click Stagehand sent that changed nothing is tried once more on the element itself (computerManager.js actOnPage):
// the element Stagehand picks for the instruction, by its XPath, clicked as a person clicks it (D-310): scrolled into
// view, the mouse moved to its centre, then pressed and let go there, never a script's element.click().

/** A page whose XPath finds `box` (an element's box) or nothing, recording what it was asked and what it was sent. */
function pageWith(box) {
  const did = [];
  const element = box && {
    scrollIntoView: async () => did.push(["scrollIntoView"]),
    boundingBox: async () => box,
    click: async () => did.push(["element.click"]),
    dispose: async () => did.push(["dispose"])
  };
  return {
    did,
    evaluateHandle: async (_inPage, xpath) => {
      did.push(["find", xpath]);
      return { asElement: () => element || null };
    },
    evaluate: async () => did.push(["evaluate"]),
    mouse: {
      move: async (x, y, options) => did.push(["move", x, y, options]),
      click: async (x, y, options) => did.push(["click", x, y, options])
    }
  };
}

test("the element Stagehand picks is clicked with the mouse at its centre, after a short move there", async () => {
  const stagehand = { observe: async () => ({ data: [{ description: "no selector" }, { selector: "xpath=/html/body/button[2]" }] }) };
  const page = pageWith({ x: 100, y: 200, width: 40, height: 20 });
  assert.equal(await clickDirectly(stagehand, page, "click Add to cart"), true);
  assert.deepEqual(page.did, [
    ["find", "/html/body/button[2]"],
    ["scrollIntoView"],
    ["move", 120, 210, { steps: 8 }],
    ["click", 120, 210, { delay: 60 }],
    ["dispose"]
  ]);
});

test("a click whose element Stagehand doesn't find, or the page no longer has, clicks nothing", async () => {
  const nothing = pageWith({ x: 0, y: 0, width: 1, height: 1 });
  assert.equal(await clickDirectly({ observe: async () => ({ data: [{ description: "no selector" }] }) }, nothing, "click Buy"), false);
  assert.deepEqual(nothing.did, [], "the page isn't asked at all");
  const gone = pageWith(null);
  assert.equal(await clickDirectly({ observe: async () => ({ data: [{ selector: "xpath=//a" }] }) }, gone, "click Buy"), false);
  assert.deepEqual(gone.did, [["find", "//a"]]);
});

test("an element with no box on the screen (hidden) is not clicked", async () => {
  const page = pageWith({ x: 0, y: 0, width: 0, height: 0 });
  page.evaluateHandle = async (_inPage, xpath) => {
    page.did.push(["find", xpath]);
    return {
      asElement: () => ({
        scrollIntoView: async () => page.did.push(["scrollIntoView"]),
        boundingBox: async () => null,
        dispose: async () => page.did.push(["dispose"])
      })
    };
  };
  assert.equal(await clickDirectly({ observe: async () => ({ data: [{ selector: "xpath=//a" }] }) }, page, "click Buy"), false);
  assert.deepEqual(page.did, [["find", "//a"], ["scrollIntoView"], ["dispose"]]);
});
