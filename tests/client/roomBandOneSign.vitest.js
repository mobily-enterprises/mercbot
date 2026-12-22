import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import MercbotRoomScene from "../../src/components/mercbot/MercbotRoomScene.vue";

// A room's band (item 10) and its whole picture each have a name sign, a Mercbot and the leader: only one set is there
// to tap, read or reach by the keyboard at a time (item 18), even while the whole picture still fades out under the band.
// In the band, the whole picture's sign, things and cast are inert and hidden from what a screen reader reads; out of it,
// nothing is.
const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });
const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const CHAT = {
  id: "4",
  title: "Garden plans",
  kind: "public",
  leaderBotId: 2,
  people: [{ userId: 7, name: "Sam Bianchi" }],
  bots: [{ botId: 1, name: "Mercbot" }, { botId: 2, name: "Chef", color: "#2B74D8", shape: "cloud" }]
};
async function render(props) {
  const app = createSSRApp({ render: () => h(MercbotRoomScene, { chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, scene: "studio", ...props }) });
  app.use(vuetify());
  return renderToString(app);
}
/** How the element with class `name` stands: whether it is inert, and whether it is hidden from screen readers. */
function standing(html, name) {
  const tag = html.match(new RegExp(`<[a-z]+\\b[^>]*\\bclass="(?:[^"]*\\s)?${name}(?:\\s[^"]*)?"[^>]*>`, "u"))?.[0];
  if (!tag) return "not drawn";
  return `${/\sinert(?:=""|\s|>)/u.test(tag) ? "inert" : "live"}, ${/\saria-hidden="true"/u.test(tag) ? "hidden" : "read"}`;
}
const PARTS = ["mb-scene__sign", "mb-scene__pan--things", "mb-scene__cast", "mb-scene__band-sign"];

describe("a room's one name sign", () => {
  it("in the band, is the band's: the whole picture's sign, things and cast are inert and unread", async () => {
    const html = await render({ band: true });
    expect(PARTS.map((name) => `${name}: ${standing(html, name)}`)).toEqual([
      "mb-scene__sign: inert, hidden",
      "mb-scene__pan--things: inert, hidden",
      "mb-scene__cast: inert, hidden",
      "mb-scene__band-sign: live, read"
    ]);
  });

  it("with the whole picture, is the picture's, and no band is drawn", async () => {
    const html = await render({});
    expect(PARTS.map((name) => `${name}: ${standing(html, name)}`)).toEqual([
      "mb-scene__sign: live, read",
      "mb-scene__pan--things: live, read",
      "mb-scene__cast: live, read",
      "mb-scene__band-sign: not drawn"
    ]);
  });
});
