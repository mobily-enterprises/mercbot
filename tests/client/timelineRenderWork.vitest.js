import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import MarkdownIt from "markdown-it";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// The app cards read the apps' routes as they show; none is in these chats.
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

// The work a chat's timeline does as it draws a page of messages (speed pass): a chat opens on its newest page, a
// hundred messages, and draws them again at every step of its bots' work (the status line) and every message that
// arrives. Counted, not timed: the components each message makes and the bot replies' Markdown read.
// The status line's live screen opens the computer's stream; a stand-in only notes it.
beforeEach(() => {
  setCurrentHome("rossi");
  vi.stubGlobal("EventSource", class {
    addEventListener() {}
    close() {}
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const ANNA = { userId: "1", name: "Anna Rossi" };
const CHAT = { id: "9", kind: "public", title: null, directBotId: null, people: [ANNA], bots: [CHEF] };
const REPLY = (n) => `Here is what I found for **request ${n}**:\n\n- The quote is £4,200\n- Delivery takes *two weeks*\n\n` +
  "```json\n{\"total\": 10}\n```\n\nShall I book it?";
/** A page of a long chat: `count` messages, the person's and the bot's in turn. */
const page = (count) => Array.from({ length: count }, (_, index) => {
  const bot = index % 2 === 1;
  return {
    id: String(1000 + index),
    kind: "text",
    role: bot ? "bot" : "user",
    authorUserId: bot ? null : "1",
    authorBotId: bot ? "7" : null,
    body: { text: bot ? REPLY(index) : `Question ${index}?` },
    createdAt: "2026-11-22T10:00:00.000Z"
  };
});

/** Draws the timeline once, as the server renders a page: the components it made and the Markdown it read. */
async function draw(props, { dark = false } = {}) {
  let components = 0;
  let menus = 0;
  const app = createSSRApp({ render: () => h(MercbotTimeline, { me: "1", chat: CHAT, ...props }) });
  app.mixin({
    beforeCreate() {
      components += 1;
      if (this.$options.name === "VMenu") menus += 1;
    }
  });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true, theme: { ...createMaterialVuetifyOptions(theme).theme, defaultTheme: dark ? "dark" : "light" } }));
  const render = vi.spyOn(MarkdownIt.prototype, "render");
  const started = performance.now();
  const html = await renderToString(app);
  const ms = performance.now() - started;
  const markdown = render.mock.calls.length;
  render.mockRestore();
  return { html, components, menus, markdown, ms };
}

describe("a page of a hundred messages", () => {
  it("makes as many menus for a hundred messages as for two: React and More open one menu each, at the button pressed", async () => {
    const two = await draw({ messages: page(2) });
    const hundred = await draw({ messages: page(100) });
    console.info(`[measure] menus: 2 messages ${two.menus}, 100 messages ${hundred.menus}; components: ${two.components}, ${hundred.components}`);
    // The timeline's React and More menu, and its right-click menu.
    expect([two.menus, hundred.menus]).toEqual([2, 2]);
    expect(hundred.html.match(/aria-label="React"/gu)).toHaveLength(50);
    expect(hundred.html.match(/aria-label="More"/gu)).toHaveLength(100);
    expect(hundred.html.match(/aria-haspopup="menu"/gu)).toHaveLength(150);
  });

  it("reads each bot reply's Markdown once, however often the timeline is drawn again", async () => {
    const messages = page(100);
    const first = await draw({ messages });
    const again = await draw({ messages, status: "Looking at the quotes" });
    console.info(`[measure] 100 messages: first draw ${first.markdown} Markdown reads, ${first.components} components, ${first.ms.toFixed(1)} ms; drawn again ${again.markdown} reads, ${again.ms.toFixed(1)} ms`);
    expect(first.markdown).toBe(50);
    expect(again.markdown).toBe(0);
    expect(again.html).toContain("<strong>request 99</strong>");
  });
});

describe("a bot reply kept between draws", () => {
  it("draws its mention chips in the theme's tone again when the theme changes", async () => {
    const reply = {
      id: "77", kind: "text", role: "bot", authorUserId: null, authorBotId: "7",
      body: { text: "Ask <@bot:7> about it.", mentions: [{ id: "7", name: "Chef", color: "#E65100" }] },
      createdAt: "2026-11-22T10:00:00.000Z"
    };
    const chip = (html) => /class="mb-mention-chip" style="color:([^"]*)"/u.exec(html)?.[1];
    const light = await draw({ messages: [reply] });
    const dark = await draw({ messages: [reply] }, { dark: true });
    const lightAgain = await draw({ messages: [reply] });
    // The bot's orange mixed toward black in the light theme, toward white in the dark one.
    expect([chip(light.html), chip(dark.html), chip(lightAgain.html)]).toEqual(["rgb(189, 66, 0)", "rgb(236, 125, 64)", "rgb(189, 66, 0)"]);
    expect([light.markdown, dark.markdown, lightAgain.markdown]).toEqual([1, 1, 1]);
  });
});
