import { readFileSync } from "node:fs";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A bot's own chat, its den, shows its computer as Mercbot's chat does (plan item 25; the owner, 22 Dec: every chat with
// a bot keeps its computer, D-197): a small desk computer beside the bot, the same switch (its screen's peek), and a
// chat between two people (a quiet corner) has none. The computer's picture is a stand-in, asleep.
vi.mock("../../src/components/mercbot/sharedScreen.js", () => import("./sharedScreenDouble.js"));
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
const { default: MercbotRoomScene } = await import("../../src/components/mercbot/MercbotRoomScene.vue");

/** `component` drawn with `props` as the page draws it, its HTML. */
async function drawn(component, props) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.config.warnHandler = () => {};
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}
/** The desk computers drawn: each its screen's chat, and whether its screen is the computer's tappable screen. */
const desks = (html) => [...html.matchAll(/<div class="mb-amazing__monitor"[\s\S]*?data-chat="([^"]*)"/gu)].map(([desk, chat]) => [chat, /aria-label="Computer: watch it work, or take over"/u.test(desk)]);

const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const PENNY = { id: "5", name: "Penny", color: "#2B74D8", shape: "round" };

describe("a den's computer", () => {
  it("is a desk computer beside the den's bot, showing its chat's computer, with the computer's switch", async () => {
    expect(desks(await drawn(MercbotAmazingHeader, { bot: PENNY, den: true, ownChat: "12" }))).toEqual([["12", true]]);
  });

  it("is still beside Mercbot in his own chat", async () => {
    expect(desks(await drawn(MercbotAmazingHeader, { bot: GUIDE, ownChat: "2" }))).toEqual([["2", true]]);
  });

  it("is none in a quiet corner between two people", async () => {
    const QUIET = { id: "30", directPerson: { userId: "8", name: "Anna Rossi" }, people: [{ userId: 8, name: "Anna Rossi" }, { userId: 7, name: "Sam Bianchi" }], bots: [] };
    expect((await drawn(MercbotRoomScene, { chat: QUIET, me: "7", title: "Anna Rossi", guide: GUIDE })).includes("mb-screen-slot")).toBe(false);
  });

  it("is given the den's chat by the shell, as Mercbot's own chat is, and no room's", () => {
    const shell = readFileSync(new URL("../../src/components/mercbot/MercbotShell.vue", import.meta.url), "utf8");
    expect(/:own-chat="!amazingRoom && currentChat \? String\(currentChat\.id\) : ''"/u.test(shell)).toBe(true);
  });
});
