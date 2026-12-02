import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { liveHandovers } from "../../src/components/mercbot/liveScreens.js";
import MercbotHandoverCard from "../../src/components/mercbot/MercbotHandoverCard.vue";

// One live screen of a chat's computer (D-187, D-197; the person, 1 Dec: the screen in a "Your turn" card scrolled away
// while the bot went on working): the chat's newest open card shows it, unless a bot is working, when it's under the
// status line; any other open card folds to its row.
const card = (id, botId, status = "pending", task = `Task ${id}`) => ({ id, kind: "handover", authorBotId: botId, body: { status, task } });

describe("which cards show their computer live", () => {
  it("is the chat's newest open card, whichever bot asked", () => {
    const messages = [card(1, "7"), card(2, "7"), card(3, "8"), card(4, "7", "done"), { id: 5, kind: "text", authorBotId: "7", body: {} }];
    expect([...liveHandovers(messages, false)]).toEqual(["3"]);
    expect([...liveHandovers([card(1, "7", "replaced")], false)]).toEqual([]);
  });

  it("is none while a bot works, as the screen is under the status line", () => {
    expect([...liveHandovers([card(1, "7"), card(2, "8")], true)]).toEqual([]);
  });
});

async function render(props) {
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  const app = createSSRApp({ render: () => h(MercbotHandoverCard, { chatId: "17", me: "1", ...props }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  const html = await renderToString(app);
  vi.unstubAllGlobals();
  return html;
}

describe("a 'Your turn' card", () => {
  it("open and live, shows the card; open but not live, folds to its row saying whose turn it is", async () => {
    const message = card(2, "7", "pending", "Make the first post");
    const live = await render({ message, live: true });
    expect(live).toContain("mb-handover__screen");
    expect(live).not.toContain("mb-handover-row");
    const folded = await render({ message, live: false });
    expect(folded).not.toContain("mb-handover__screen");
    expect(folded).toMatch(/mb-handover-row__summary[^>]*>Your turn · Make the first post</u);
  });

  it("names the chat's computer, whichever bot asked", async () => {
    expect(await render({ message: card(2, "8", "done", "Sign in"), live: false })).toMatch(/mb-handover-row__label[^>]*>This chat&#39;s computer</u);
  });

  it("replaced by a newer one, says so on its row", async () => {
    expect(await render({ message: card(1, "7", "replaced", "Sign in") })).toMatch(/mb-handover-row__summary[^>]*>Replaced · Sign in</u);
  });
});
