import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// While Mercbot sleeps a room holds still (plan item 2, P17): he sleeps, and every other face there, in the whole picture
// and in the band (item 10), is given the middle as its gaze, so none of them glances about. Each face is drawn here as
// what it was given: whose, its state and its gaze.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({
  default: {
    props: { bot: Object, size: Number, state: String, gaze: Object, still: Boolean, lid: String },
    render() {
      return h("span", { class: "face", "data-face": `${this.bot.name} ${this.state} ${this.gaze ? `${this.gaze.x},${this.gaze.y}` : "glancing"}` });
    }
  }
}));
const { default: MercbotRoomScene } = await import("../../src/components/mercbot/MercbotRoomScene.vue");

const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });
const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const CHAT = {
  id: "4",
  title: "Garden plans",
  kind: "public",
  leaderBotId: 2,
  people: [{ userId: 7, name: "Sam Bianchi" }],
  bots: [{ botId: 1, name: "Mercbot" }, { botId: 2, name: "Chef", color: "#2B74D8", shape: "cloud" }, { botId: 3, name: "Penny", color: "#2E7D32", shape: "cloud" }]
};
/** The faces the scene draws, in order, as `name state gaze`. */
async function faces(props) {
  const app = createSSRApp({ render: () => h(MercbotRoomScene, { chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, scene: "studio", ...props }) });
  app.use(vuetify());
  const html = await renderToString(app);
  return [...html.matchAll(/data-face="([^"]*)"/gu)].map((match) => match[1]);
}

describe("a room while Mercbot sleeps", () => {
  it("gives every other face the middle to look at, in the whole picture", async () => {
    expect(await faces({ state: "asleep" })).toEqual(["Mercbot asleep glancing", "Chef idle 0,0", "Penny idle 0,0"]);
  });

  it("gives the band's leader the middle to look at too", async () => {
    expect(await faces({ state: "asleep", band: true })).toEqual(["Mercbot asleep glancing", "Chef idle 0,0", "Penny idle 0,0", "Mercbot asleep glancing", "Chef idle 0,0"]);
  });

  it("lets them glance about while he is awake", async () => {
    expect(await faces({ state: "idle", band: true })).toEqual(["Mercbot idle glancing", "Chef idle glancing", "Penny idle glancing", "Mercbot idle glancing", "Chef idle glancing"]);
  });
});
