import { h, provide, shallowRef } from "vue";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";

// Sending an invitation from a room's invite card (J10, plan item 40): the home's invitation goes once. When it went but
// the room couldn't keep it, the card says so and is done: pressing Send again would send the home's invitation a second
// time. This copy turns invitations on, as one serving many people does (config/extensions.js); the invitation's routes
// answer as the room refusing it.
vi.mock("../../config/public.js", async (actual) => {
  const real = await actual();
  return { ...real, config: { ...real.config, workspaceInvitations: { ...real.config.workspaceInvitations, enabled: true } } };
});
const sent = [];
vi.mock("../../src/components/mercbot/roomInvitations.js", async (actual) => ({
  ...(await actual()),
  inviteIntoRoom: vi.fn(async (invitation) => {
    sent.push(invitation.email);
    return { inviteId: "91", status: "sent", link: "", roomFailed: true };
  })
}));
const { CHAT_CARD_HOST_KEY } = await import("../../src/components/mercbot/chatCardHost.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { useHomes } = await import("../../src/components/mercbot/homesApi.js");
const { default: MercbotInviteDialog } = await import("../../src/components/mercbot/MercbotInviteDialog.vue");

const ROOM = { id: "40", title: "Launch party", kind: "public", people: [{ userId: 7, name: "Sara Rossi" }], bots: [] };

describe("the invite card's Send", () => {
  it("sends the home's invitation once when the room couldn't keep it, says so, and is done", async () => {
    setCurrentHome("bakery");
    useHomes().homes.value = [{ slug: "bakery", name: "Bakery", role: "owner" }];
    const mounted = bareMount({
      setup() {
        provide(CHAT_CARD_HOST_KEY, { element: shallowRef("#cards"), on: shallowRef(true) });
        return () => h(MercbotInviteDialog, { modelValue: true, chat: ROOM, me: "7" });
      }
    }, {}, [createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true })]);
    const card = mounted.instance.subTree.component.setupState;
    card.byEmail = true;
    card.email = "dana@example.com";
    await card.sendInvitation();
    await card.sendInvitation();
    expect([sent, card.problem, card.finished]).toEqual([
      ["dana@example.com"],
      "The invitation went, but “Launch party” couldn't keep it: add them here once they join.",
      true
    ]);
    mounted.unmount();
  });
});
