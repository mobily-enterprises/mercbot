import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMountChild } from "./bareMount.js";
import { sceneCast } from "../../src/components/mercbot/roomScenes.js";
import { peekOf, tappableName } from "../../src/components/mercbot/tappables.js";
import MercbotRoomScene from "../../src/components/mercbot/MercbotRoomScene.vue";

// The people and bots standing in a room are buttons (P5, item 30): a tap peeks with their Card, a Message (their den,
// or a quiet corner with a person) and the likeliest next step (Stop while a bot works, else Make leader, else Take
// out); a star stands over the room's leader; a file dropped on a bot offers to add it to what the bot knows.
const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });
const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const CHAT = {
  id: "4",
  title: "Garden plans",
  kind: "public",
  leaderBotId: 3,
  people: [{ userId: 7, name: "Sam Bianchi" }, { userId: 8, name: "Anna Rossi" }],
  bots: [{ botId: 1, name: "Mercbot" }, { botId: 2, name: "Coder", color: "#2B74D8", shape: "cloud" }, { botId: 3, name: "Chef", color: "#2B74D8", shape: "cloud" }]
};
const MANAGER = { removeMembers: true, addBots: true, removeBots: true };
const VISITOR = { removeMembers: false, addBots: false, removeBots: false };
const cast = (working = []) => sceneCast({ chat: CHAT, me: "7", guide: GUIDE, working });
const member = (key, working) => cast(working).shown.find((entry) => entry.key === key);
const actions = (key, rights, working) => peekOf("figure", { chat: CHAT, member: member(key, working) }, rights).actions.map((action) => action.id);
const labels = (html) => [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/gu)].map((match) => match[1].replace(/&#39;/gu, "'"));
async function render(props) {
  const app = createSSRApp({ render: () => h(MercbotRoomScene, props) });
  app.use(vuetify());
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}

describe("a figure's peek", () => {
  it("offers a bot's card, a message, and making it the leader as the likeliest next", () => {
    expect(actions("bot-2", MANAGER)).toEqual(["card", "message", "leader"]);
  });

  it("offers taking the leader out, since it leads already", () => {
    expect(actions("bot-3", MANAGER)).toEqual(["card", "message", "takeout"]);
  });

  it("offers Stop first among the next steps while the bot works", () => {
    expect(actions("bot-2", MANAGER, ["2"])).toEqual(["card", "message", "stop"]);
  });

  it("offers a person's card, a message in a quiet corner, and taking them out to who manages the room", () => {
    expect([actions("person-8", MANAGER), actions("person-8", VISITOR)]).toEqual([["card", "message", "takeout"], ["card", "message"]]);
  });

  it("offers only your own card on you", () => {
    expect(actions("person-7", MANAGER)).toEqual(["card"]);
  });

  it("names the leader as the leader", () => {
    expect([tappableName("figure", { member: member("bot-3") }), tappableName("figure", { member: member("bot-2") })]).toEqual(["Chef, the leader", "Coder"]);
  });
});

describe("the figures in a room scene", () => {
  it("are buttons, Mercbot's being his menu, with a star over the leader", async () => {
    const html = await render({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, scene: "studio" });
    expect([
      labels(html).filter((label) => ["Mercbot: you, your homes and what you can do here", "You", "Anna", "Coder", "Chef, the leader"].includes(label)),
      [...html.matchAll(/mb-scene__star/gu)].length
    ]).toEqual([["Mercbot: you, your homes and what you can do here", "You", "Anna", "Coder", "Chef, the leader"], 1]);
  });

  it("pass what a figure's peek does up as the room's act, with who it is", () => {
    const acted = [];
    const mounted = bareMountChild(MercbotRoomScene, () => ({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, onAct: (event) => acted.push(event) }), {}, [vuetify()]);
    const coder = member("bot-2");
    mounted.state().act({ thing: "figure", action: "leader", place: { ...mounted.state().place, member: coder } });
    expect(acted.map((event) => [event.thing, event.action, event.place.chat.id, event.member.key])).toEqual([["figure", "leader", "4", "bot-2"]]);
    mounted.unmount();
  });

  it("offer a file dropped on a bot as its knowledge, and take no drop on a person", () => {
    const acted = [];
    const mounted = bareMountChild(MercbotRoomScene, () => ({ chat: CHAT, me: "7", title: "Garden plans", guide: GUIDE, onAct: (event) => acted.push(event) }), {}, [vuetify()]);
    const file = { name: "recipes.pdf" };
    const drop = () => ({ dataTransfer: { types: ["Files"], files: [file] }, preventDefault() { this.prevented = true; } });
    const onBot = drop();
    const onPerson = drop();
    mounted.state().droppedOn(onBot, member("bot-2"));
    mounted.state().droppedOn(onPerson, member("person-8"));
    expect([acted.map((event) => [event.thing, event.action, event.member.key, event.files]), Boolean(onBot.prevented), Boolean(onPerson.prevented)])
      .toEqual([[["figure", "knowledge", "bot-2", [file]]], true, false]);
    mounted.unmount();
  });
});
