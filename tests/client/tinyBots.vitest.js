import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { tinyCloudMarkup, tinyCloudParts } from "../../src/components/mercbot/tinyCloud.js";
import { TINY_CLOUD_ADD_GLYPH, TINY_CLOUD_GLYPH, TINY_CLOUD_SMILE_GLYPH } from "../../src/theme/icons.js";

// A tiny bot is a cloud with big manga eyes (D-229, the person's request of 2026-12-03): the "seen" mark a bot puts on
// a message, a bot mentioned in a reply and the bot and reaction icons, never a round face with two plain eyes.
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

beforeEach(() => setCurrentHome("rossi"));

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "storm", archived: false, waitingTask: null };
const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const KITCHEN = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [ANNA, BEN], bots: [CHEF] };
const message = (id, fields) => ({ id, kind: "text", createdAt: "2026-12-03T10:00:00.000Z", authorUserId: null, authorBotId: null, ...fields });

async function timeline(messages) {
  const app = createSSRApp({ render: () => h(MercbotTimeline, { me: "1", chat: KITCHEN, messages }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "").replaceAll("&#39;", "'");
}

/** The SVG elements of the first tiny cloud in some HTML: each as its tag and its attributes. */
function cloudIn(html) {
  const svg = /<svg class="mb-tiny-cloud"[^>]*>(.*?)<\/svg>/su.exec(html);
  if (!svg) return null;
  const open = /<svg class="mb-tiny-cloud"([^>]*)>/u.exec(svg[0])[1];
  const parts = [...svg[1].matchAll(/<(\w+) ([^>]*?)\/?>/gu)].map(([, tag, attrs]) => ({
    tag,
    ...Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/gu)].map(([, key, value]) => [key, value]))
  }));
  return { open, parts };
}

/** The two eyes' whites, irises and highlights in a tiny cloud's parts, as [cx, rx, ry] or [cx, r]. */
const eyesOf = (parts) => ({
  whites: parts.filter((part) => part.tag === "ellipse" && part.fill === "#FFFFFF" && Number(part.rx) > 12).map((part) => [part.cx, part.rx, part.ry]),
  irises: parts.filter((part) => part.fill === "#241B33").map((part) => [part.cx, part.rx, part.ry]),
  highlights: parts.filter((part) => part.fill === "#FFFFFF" && Number(part.rx || part.r) < 6).map((part) => [part.cx, part.rx || part.r]),
  lashes: parts.filter((part) => part.tag === "path" && part.stroke === "#241B33").length
});

const MANGA_EYES = {
  whites: [["35", "14", "18.5"], ["65", "14", "18.5"]],
  irises: [["35", "9.4", "13.4"], ["65", "9.4", "13.4"]],
  highlights: [["31.6", "5.2"], ["39", "2.6"], ["61.6", "5.2"], ["69", "2.6"]],
  lashes: 2
};

describe("a tiny bot (D-229)", () => {
  it("is the bots' cumulus with two big manga eyes: each white half the cloud's height, a dark iris, two highlights and a lash", () => {
    const parts = tinyCloudParts("#E65100").map(({ tag, attrs }) => ({ tag, ...Object.fromEntries(Object.entries(attrs).map(([key, value]) => [key, String(value)])) }));
    // The cumulus of D-44: three puffs and a rounded base, in the colour given.
    expect(parts.filter((part) => part.fill === "#E65100" && part.tag !== "ellipse").map((part) => part.tag)).toEqual(["circle", "circle", "circle", "rect"]);
    expect(eyesOf(parts)).toEqual(MANGA_EYES);
  });

  it("marks a message a bot has seen (👀) with a tiny cloud in the bot's colour, never the eyes emoji on a round pill", async () => {
    const asked = message("41", { role: "user", authorUserId: "1", body: { text: "Is the oven on?", reactions: { "bot:7": "👀" } } });
    const html = await timeline([asked]);
    const pill = /<span class="mb-reaction__one[^"]*">(.*?)<\/span>/su.exec(html)?.[1] ?? "";
    expect(pill).not.toContain("👀");
    const cloud = cloudIn(pill);
    expect(cloud.open).toContain('role="img" aria-label="Seen by Chef"');
    expect(cloud.parts.filter((part) => part.tag !== "ellipse" && part.fill === "#E65100").map((part) => part.tag)).toEqual(["circle", "circle", "circle", "rect"]);
    expect(eyesOf(cloud.parts)).toEqual(MANGA_EYES);
  });

  it("marks a message a person has seen (👀) with Mercbot's own orange tiny cloud", async () => {
    const said = message("42", { role: "bot", authorBotId: "7", body: { text: "The oven is on.", reactions: { "user:2": "👀" } } });
    const cloud = cloudIn(await timeline([said]));
    expect(cloud.open).toContain('aria-label="Seen"');
    expect(cloud.parts.filter((part) => part.fill === "#FD690F").map((part) => part.tag)).toEqual(["circle", "circle", "circle", "rect", "ellipse", "ellipse"]);
  });

  it("draws a bot mentioned in a reply as a tiny cloud in its colour, not a ball with two dots", async () => {
    const reply = message("43", { role: "bot", authorBotId: "7", body: { text: "Ask <@bot:7> about it.", mentions: [{ id: "7", name: "Chef", color: "#E65100" }] } });
    const html = await timeline([reply]);
    const chip = /<span class="mb-mention-chip"[^>]*>(.*?)Chef<\/span>/su.exec(html)?.[1];
    expect(chip).toBe(tinyCloudMarkup({ color: "#E65100", size: 14 }).replaceAll("&#39;", "'"));
    expect(html).not.toContain("mb-mention-chip__face");
    expect(eyesOf(cloudIn(chip).parts)).toEqual(MANGA_EYES);
  });

  it("draws the intro's bots as tiny clouds with big manga eyes: the main bot meeting you and as the cursor, and the team of three", async () => {
    const { default: MercbotIntro } = await import("../../src/components/mercbot/MercbotIntro.vue");
    const slideHtml = async (slide) => {
      const app = createSSRApp({ render: () => h(MercbotIntro) });
      app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
      app.mixin({ serverPrefetch() { if (this.$.type === MercbotIntro) this.$.setupState.slide = slide; } });
      return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
    };
    const clouds = (html) => [...html.matchAll(/<svg class="mb-tiny-cloud" width="(\d+)"[^>]*>(.*?)<\/svg>/gsu)].map(([, size, inner]) => {
      const { parts } = cloudIn(`<svg class="mb-tiny-cloud">${inner}</svg>`);
      return [size, parts.find((part) => part.tag === "rect").fill, eyesOf(parts).whites.length];
    });
    const pages = await Promise.all([0, 1, 2].map(slideHtml));
    expect(pages.map(clouds)).toEqual([
      [["58", "#1C1C1C", 2]],
      [["22", "#1C1C1C", 2]],
      [["74", "#FB2B3E", 2], ["74", "#13B7A2", 2], ["74", "#1E86FC", 2]]
    ]);
    expect(pages.some((page) => page.includes("mb-face"))).toBe(false);
  });

  it("is the icon of a bot and of reacting, in one colour: the cloud with each eye cut out, its iris filled back and two highlights cut from it", () => {
    const { aliases } = createMaterialVuetifyOptions(theme).icons;
    expect([aliases.smartToy, aliases.mood, aliases.addReaction]).toEqual([`svg:${TINY_CLOUD_GLYPH}`, `svg:${TINY_CLOUD_SMILE_GLYPH}`, `svg:${TINY_CLOUD_ADD_GLYPH}`]);
    // Subpaths: the cloud, then per eye its white (cut out, clockwise), its iris (filled, anticlockwise) and two highlights.
    const sweeps = (glyph) => glyph.split("M").slice(2, 10).map((path) => /A[\d.]+ [\d.]+ 0 1 ([01])/u.exec(path)?.[1]);
    expect(TINY_CLOUD_GLYPH.split("M").length - 1).toBe(9);
    expect(sweeps(TINY_CLOUD_GLYPH)).toEqual(["1", "0", "1", "1", "1", "0", "1", "1"]);
    expect(sweeps(TINY_CLOUD_SMILE_GLYPH)).toEqual(["1", "0", "1", "1", "1", "0", "1", "1"]);
  });
});
