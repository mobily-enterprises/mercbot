import { h } from "vue";
import { VIcon } from "vuetify/components/VIcon";
import { describe, expect, it } from "vitest";
import { ON_IDENTITY, PAPER } from "../../src/theme/palettes.js";
import { TILE_GLYPHS } from "../../src/components/mercbot/appsCatalogue.js";
import { attributes, rendered } from "./ssrRendered.js";

// An app's tile (MercbotPluginLogo.vue) without a logo of ours: a maker's own icon, full colour, sits on a white tile
// with a thin border (D-34); with neither, the tile is the app's colour with its kind's glyph drawn white on it, else a
// generic one (D-33).
const { default: MercbotPluginLogo } = await import("../../src/components/mercbot/MercbotPluginLogo.vue");

const tile = async (plugin) => (await rendered(MercbotPluginLogo, { plugin, size: 40 })).html;
const styleOf = (html) => attributes(/<span class="mb-plugin-logo"[^>]*>/u.exec(html)[0]).style;
/** The glyph `icon` as the tile draws it: white, half the tile's size. */
const glyph = async (icon) => (await rendered({ render: () => h(VIcon, { icon, size: 20, color: ON_IDENTITY }) })).html;

describe("an app's tile", () => {
  it("shows a maker's own icon on a white tile with a thin border", async () => {
    const html = await tile({ id: "acme", name: "Acme", logoImage: "https://acme.example/icon.png", color: "#123456" });
    expect(attributes(/<img[^>]*>/u.exec(html)[0])).toEqual({ src: "https://acme.example/icon.png", alt: "", width: "28", height: "28" });
    expect(styleOf(html)).toBe(`width:40px;height:40px;border-radius:10px;background:${PAPER};box-shadow:inset 0 0 0 1px rgba(var(--v-theme-on-surface), 0.08);`);
  });

  it("draws its kind's glyph on its colour when it has no icon", async () => {
    const html = await tile({ id: "notes", name: "Notes", icon: "notes", color: "#123456" });
    expect(styleOf(html)).toBe("width:40px;height:40px;border-radius:10px;background:#123456;");
    expect(html).toContain(await glyph(TILE_GLYPHS.notes));
    expect(html).not.toContain("<img");
  });

  it("draws the generic glyph for a kind it doesn't know", async () => {
    const html = await tile({ id: "odd", name: "Odd", icon: "nope", color: "#123456" });
    expect(html).toContain(await glyph("$extension"));
  });
});
