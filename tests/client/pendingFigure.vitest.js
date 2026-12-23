import { createSSRApp, h, provide, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";

// Inviting someone new from a room's "+" (J10, plan item 40): until they join, whoever was invited into the room stands
// in its picture greyed, with an envelope, and nothing to tap; and Mercbot's "invite anna@x.com" opens the invite card
// with the address filled in, never sent (its Send, which sends the one invitation, is inviteCardSend.vitest.js's). This copy turns invitations on, as one serving
// many people does (config/extensions.js).
vi.mock("../../config/public.js", async (actual) => {
  const real = await actual();
  return { ...real, config: { ...real.config, workspaceInvitations: { ...real.config.workspaceInvitations, enabled: true } } };
});
const { CHAT_CARD_HOST_KEY } = await import("../../src/components/mercbot/chatCardHost.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { useHomes } = await import("../../src/components/mercbot/homesApi.js");
const { invitePrefill } = await import("../../src/components/mercbot/openTarget.js");
const { invitedFigures, rememberWaiting, waitingToJoin } = await import("../../src/components/mercbot/roomInvitations.js");
const { sceneCast } = await import("../../src/components/mercbot/roomScenes.js");
const { default: MercbotRoomScene } = await import("../../src/components/mercbot/MercbotRoomScene.vue");
const { default: MercbotInviteDialog } = await import("../../src/components/mercbot/MercbotInviteDialog.vue");

const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });
const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const ROOM = {
  id: "40",
  title: "Launch party",
  kind: "public",
  people: [{ userId: 7, name: "Sara Rossi" }],
  bots: [{ botId: 1, name: "Mercbot" }, { botId: 2, name: "Chef", color: "#2B74D8", shape: "cloud" }]
};
const DANA = { inviteId: "91", email: "dana.bianchi@example.com" };

afterEach(() => {
  rememberWaiting(ROOM.id, []);
  invitePrefill.value = null;
});

describe("who waits to join a room", () => {
  it("is the room's invitations the home still lists as open, in the room's order", () => {
    const home = [{ id: 93, email: "eve@example.com" }, { id: 91, email: "dana.bianchi@example.com" }, { id: 7, email: "zed@example.com" }];
    expect(waitingToJoin(["91", "92", "93"], home)).toEqual([DANA, { inviteId: "93", email: "eve@example.com" }]);
  });

  it("stands after the room's people and before its bots, greyed, named by their address", () => {
    const cast = sceneCast({ chat: ROOM, me: "7", guide: GUIDE, invited: invitedFigures([DANA]) });
    expect(cast.shown.map((member) => member.key)).toEqual(["bot-1", "person-7", "invited-91", "bot-2"]);
    expect(cast.shown[2]).toEqual({ key: "invited-91", name: "dana.bianchi", initials: "DB", email: DANA.email, invited: true });
  });

  it("takes a place in the room as anyone does, the rest counted", () => {
    const cast = sceneCast({ chat: ROOM, me: "7", guide: GUIDE, places: 3, invited: invitedFigures([DANA]) });
    expect([cast.shown.at(-1).key, cast.more]).toEqual(["invited-91", 1]);
  });
});

/** The room drawn, as the header draws it for one of the home's owners. */
async function room() {
  const app = createSSRApp({ render: () => h(MercbotRoomScene, { chat: ROOM, me: "7", title: ROOM.title, guide: GUIDE, manages: true }) });
  app.use(vuetify());
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}

describe("the room's picture", () => {
  it("shows someone invited, greyed with an envelope, named for a screen reader, and nothing to tap", async () => {
    rememberWaiting(ROOM.id, [DANA]);
    const html = await room();
    const figure = html.match(/<span class="mb-invited[^"]*"[^>]*>[\s\S]*?<\/svg>/u)?.[0] || "";
    expect(figure).toContain('role="img"');
    expect(figure).toContain('aria-label="dana.bianchi@example.com, invited, not joined yet"');
    expect(figure).toContain('class="mb-invited__envelope"');
    expect(html).not.toMatch(/<button[^>]*aria-label="dana/u);
  });

  it("shows no one waiting once they joined", async () => {
    expect(await room()).not.toContain("mb-invited");
  });
});

/** The invite card opened in amazing mode (the chat's place for cards) on the room, for one of the home's owners. */
function inviteCard({ amazing = true, role = "owner" } = {}) {
  setCurrentHome("bakery");
  useHomes().homes.value = [{ slug: "bakery", name: "Bakery", role }];
  return bareMount({
    setup() {
      if (amazing) provide(CHAT_CARD_HOST_KEY, { element: shallowRef("#cards"), on: shallowRef(true) });
      return () => h(MercbotInviteDialog, { modelValue: true, chat: ROOM, me: "7" });
    }
  }, {}, [vuetify()]);
}
const cardState = (mounted) => mounted.instance.subTree.component.setupState;

describe("the invite card", () => {
  it("opens on someone new's email Mercbot filled in, unsent, and forgets it", () => {
    invitePrefill.value = { email: "anna@x.com" };
    const mounted = inviteCard();
    const card = cardState(mounted);
    expect([card.byEmail, card.email, card.sending, invitePrefill.value]).toEqual([true, "anna@x.com", false, null]);
    mounted.unmount();
  });

  it("opens on the home's people and bots when nothing was filled in, offering someone new by email", () => {
    const mounted = inviteCard();
    const card = cardState(mounted);
    expect([card.byEmail, card.email, card.emails]).toEqual([false, "", true]);
    mounted.unmount();
  });

  it("offers no one new by email in Classic, nor to a member, who don't send the home's invitations", () => {
    const states = [inviteCard({ amazing: false }), inviteCard({ role: "member" })].map((mounted) => {
      const { emails } = cardState(mounted);
      mounted.unmount();
      return emails;
    });
    expect(states).toEqual([false, false]);
  });
});
