import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import { SCENE_PLACES, sceneCast, sceneOf, sceneOfChat } from "../../src/components/mercbot/roomScenes.js";
import MercbotRoomScene from "../../src/components/mercbot/MercbotRoomScene.vue";
import MercbotSceneThumb from "../../src/components/mercbot/MercbotSceneThumb.vue";

const render = (component, props) => renderToString(createSSRApp({ render: () => h(component, props) }));
const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
// A chat of two people (the plan's 3.14): Sam looking, Anna the other.
const QUIET = { id: "30", directPerson: { userId: "8", name: "Anna Rossi" }, people: [{ userId: 8, name: "Anna Rossi" }, { userId: 7, name: "Sam Bianchi" }], bots: [] };

// Amazing mode's rooms are places (D-322): the scene comes from the room's name, and who's in it stands there, the home's
// Mercbot first as the one who walked the person in.
describe("a room's place", () => {
  it("is the scene its name suggests, the studio for anything else", () => {
    expect(["Building software", "Kitchen renovation", "Vegetable garden", "Family plans", "Weekly notes", ""].map(sceneOf))
      .toEqual(["neon", "kitchen", "garden", "home", "studio", "studio"]);
  });

  it("has Mercbot first, then the person looking as You, the others and the room's other bots", () => {
    const guide = { id: "1", name: "Mercbot" };
    const chat = {
      people: [{ userId: 8, name: "Anna Rossi" }, { userId: 7, name: "Sam Bianchi" }],
      bots: [{ botId: 1, name: "Mercbot" }, { botId: 2, name: "Coder", color: "#2B74D8", shape: "cloud" }]
    };
    expect(sceneCast({ chat, me: "7", guide }).shown.map((member) => [member.key, member.name, member.initials || null]))
      .toEqual([["bot-1", "Mercbot", null], ["person-7", "You", "SB"], ["person-8", "Anna", "AR"], ["bot-2", "Coder", null]]);
  });

  it("stands at most six, the rest counted", () => {
    const chat = { people: Array.from({ length: 8 }, (_, index) => ({ userId: index, name: `P${index}` })), bots: [] };
    const cast = sceneCast({ chat, me: "0", guide: { id: "1", name: "Mercbot" } });
    expect([cast.shown.length, cast.more]).toEqual([SCENE_PLACES, 3]);
  });

  it("is a quiet corner for a chat of two people, whatever its name, and the scene its name suggests for any other", () => {
    expect([sceneOfChat(QUIET, "Garden plans"), sceneOfChat({ id: "31" }, "Garden plans")]).toEqual(["quiet", "garden"]);
  });

  it("has only the two people in a quiet corner, Mercbot waiting outside", () => {
    expect(sceneCast({ chat: QUIET, me: "7", guide: GUIDE, scene: "quiet" }).shown.map((member) => member.key))
      .toEqual(["person-7", "person-8"]);
  });

  it("draws a quiet corner with its armchairs and Mercbot's shape behind the door, not Mercbot standing in it", async () => {
    const html = await render(MercbotRoomScene, { chat: QUIET, me: "7", title: "Anna Rossi", guide: GUIDE });
    expect([html.includes("mb-scene--quiet"), html.includes("mb-scene__waiting"), html.includes("data-mercbot-face"), html.includes("mb-scene__member--guide")])
      .toEqual([true, true, false, false]);
  });

  it("draws the scene it's given in place of the one the name suggests", async () => {
    expect((await render(MercbotRoomScene, { chat: { id: "32" }, title: "Building software", scene: "quiet" })).includes("mb-scene--quiet")).toBe(true);
  });

  it("is in sepia when the room is in the attic, and in its colours when it isn't", async () => {
    const attic = await render(MercbotRoomScene, { chat: { id: "33", archivedAt: "2026-12-20T10:00:00Z" }, title: "Garden" });
    const open = await render(MercbotRoomScene, { chat: { id: "34" }, title: "Garden" });
    expect([attic.includes("mb-scene--attic"), open.includes("mb-scene--attic")]).toEqual([true, false]);
  });

  it("has a thumbnail of the quiet corner, its door's glass showing Mercbot waiting", async () => {
    const [quiet, studio] = await Promise.all([render(MercbotSceneThumb, { title: "Anna", scene: "quiet" }), render(MercbotSceneThumb, { title: "Anna" })]);
    expect([quiet.includes('fill="#FD690F"'), studio.includes('fill="#FD690F"')]).toEqual([true, false]);
  });
});
