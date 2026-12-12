import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import postcss from "postcss";

// A file card's remove button (the composer's attached files, MercbotChatPanel.css) appears on hover or focus with a
// mouse; a touch screen has no hover, so there it is always shown.

/** The opacity each rule styling the remove button gives it, with its selectors and the media query it sits in ("" outside one). */
async function removeOpacities() {
  const css = await readFile(new URL("../../src/components/mercbot/MercbotChatPanel.css", import.meta.url), "utf8");
  const found = [];
  postcss.parse(css).walkRules((rule) => {
    if (!rule.selectors.some((selector) => selector.includes(".mb-file-card__remove"))) return;
    const media = rule.parent.type === "atrule" ? rule.parent.params : "";
    rule.walkDecls("opacity", (decl) => found.push({ media, selectors: rule.selectors.map((selector) => selector.trim()), opacity: decl.value }));
  });
  return found;
}

test("a file card's remove button is hidden until hovered or focused where there is hover", async () => {
  assert.deepEqual((await removeOpacities()).filter(({ media }) => media === ""), [
    { media: "", selectors: [".mb-file-card__remove"], opacity: "0" },
    {
      media: "",
      selectors: [".mb-file-card:hover .mb-file-card__remove", ".mb-file-card__remove:focus-visible", ".mb-file-card--uploading .mb-file-card__remove"],
      opacity: "1"
    }
  ]);
});

test("a file card's remove button is always shown on a touch screen", async () => {
  assert.deepEqual((await removeOpacities()).filter(({ media }) => media !== ""), [{ media: "(hover: none)", selectors: [".mb-file-card__remove"], opacity: "1" }]);
});
