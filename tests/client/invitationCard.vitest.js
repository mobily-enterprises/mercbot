import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// The Invitation card (amazing mode, plan item 6): the homes that invited the person, each with Join and No thanks, as
// the home switcher's invitations have them (useInvitations). Joining goes to the home joined; a refusal says the server's
// words under its home.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const invites = vi.hoisted(() => ({ answers: [], accept: true }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref: vueRef } = await import("vue");
  const invitations = vueRef([]);
  const refusals = vueRef({});
  return {
    homeInitial: (home) => home.name[0].toUpperCase(),
    homeTileStyle: () => ({}),
    roleLabel: (role) => ({ member: "Member", admin: "Admin" })[role],
    useInvitations: () => ({
      invitations,
      refusals,
      answering: vueRef(null),
      answerInvitation: async (invitation, decision) => {
        invites.answers.push(`${decision} ${invitation.name}`);
        if (!invites.accept) refusals.value = { [invitation.token]: "That invitation has expired." };
        else invitations.value = invitations.value.filter((entry) => entry.token !== invitation.token);
        return invites.accept;
      }
    }),
    invitationsForTest: invitations
  };
});
const { invitationsForTest } = await import("../../src/components/mercbot/homesApi.js");
const { default: MercbotInvitationCard } = await import("../../src/components/mercbot/MercbotInvitationCard.vue");

const TOM = { id: "1", token: "t1", slug: "toms-home", name: "Tom's home", role: "member" };
const BAKERY = { id: "2", token: "t2", slug: "bakery", name: "Bakery", role: "admin" };

async function card() {
  const told = [];
  const shown = await renderedWithPresses(MercbotInvitationCard, {
    open: true, onGo: (slug) => told.push(`go ${slug}`), onClose: () => told.push("close")
  });
  return { ...shown, told };
}

describe("the Invitation card", () => {
  it("lists each home that invited the person, with its role, Join and No thanks", async () => {
    invitationsForTest.value = [TOM, BAKERY];
    const { text } = await card();
    expect(text).toBe("Invitations T Tom's home Invited you as Member No thanks Join B Bakery Invited you as Admin No thanks Join");
  });

  it("joins a home with Join, and goes there", async () => {
    invitationsForTest.value = [TOM, BAKERY];
    invites.answers = [];
    invites.accept = true;
    const { drawn, told } = await card();
    await pressOf(drawn, "VBtn", "Join Tom's home")();
    expect([invites.answers, told]).toEqual([["accept Tom's home"], ["go toms-home", "close"]]);
  });

  it("says no with No thanks and stays for the next one", async () => {
    invitationsForTest.value = [TOM, BAKERY];
    invites.answers = [];
    invites.accept = true;
    const { drawn, told } = await card();
    await pressOf(drawn, "VBtn", "No thanks to Bakery")();
    expect([invites.answers, told]).toEqual([["refuse Bakery"], []]);
  });

  it("shows the server's words under a home whose answer it refused", async () => {
    invitationsForTest.value = [TOM];
    invites.accept = false;
    const { text } = await renderedWithPresses(MercbotInvitationCard, { open: true }, {
      drive: async (setup) => { await setup.answer(TOM, "accept"); }
    });
    // Tom's home stays listed, its Join there to try again.
    expect(text).toBe("Invitations T Tom's home Invited you as Member That invitation has expired. No thanks Join");
  });

  it("says so when none are left", async () => {
    invitationsForTest.value = [];
    const { text } = await card();
    expect(text).toBe("Invitations No invitations are waiting for you.");
  });
});
