import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import postcss from "postcss";

// A file card's remove button (the composer's attached files, MercbotChatPanel.css) appears on hover or focus with a
// mouse; a touch screen has no hover, so there it is always shown.

/** The opacity each rule gives the remove button, with the media query it sits in ("" outside one). */
async function removeOpacities() {
  const css = await readFile(new URL("../../src/components/mercbot/MercbotChatPanel.css", import.meta.url), "utf8");
  const found = [];
  postcss.parse(css).walkRules((rule) => {
    if (!rule.selectors.some((selector) => selector.trim() === ".mb-file-card__remove")) return;
    rule.walkDecls("opacity", (decl) => found.push({ media: rule.parent.type === "atrule" ? rule.parent.params : "", opacity: decl.value }));
  });
  return found;
}

test("a file card's remove button is hidden until hovered or focused where there is hover", async () => {
  assert.deepEqual((await removeOpacities()).filter(({ media }) => media === ""), [{ media: "", opacity: "0" }]);
});

test("a file card's remove button is always shown on a touch screen", async () => {
  assert.deepEqual((await removeOpacities()).filter(({ media }) => media !== ""), [{ media: "(hover: none)", opacity: "1" }]);
});
