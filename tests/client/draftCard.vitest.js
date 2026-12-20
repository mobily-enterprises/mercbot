import { nextTick, reactive, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount, bareMountChild } from "./bareMount.js";

// A draft the bot wrote for the person to send (the chat's draft card): Send or Discard is sent once however often it's
// pressed, until the answer comes; one that didn't go through leaves the card ready to try again.
const { default: MercbotDraftCard } = await import("../../src/components/mercbot/MercbotDraftCard.vue");

const DRAFT = { id: "41", kind: "draft", body: { status: "pending", to: "ben@example.com", via: "Email", text: "See you at six." } };

describe("a draft's Send and Discard", () => {
  it("sends Discard once when it's pressed again before the answer comes, and lets it be pressed again once it failed", () => {
    const settled = [];
    const card = bareMount(MercbotDraftCard, { message: DRAFT, onSettle: (answer, onFail) => settled.push({ answer, onFail }) });
    card.setup.discard();
    card.setup.discard();
    card.setup.send();
    expect(settled.map(({ answer }) => answer.action)).toEqual(["discard"]);
    settled[0].onFail();
    card.setup.discard();
    expect(settled.map(({ answer }) => answer.action)).toEqual(["discard", "discard"]);
    card.unmount();
  });
});

// A Send that may or may not have gone (quality pass, 2026-12-06): the card says where to look, by the draft's own app,
// never "Sedna" for an email.
describe("a draft whose last Send may have gone", () => {
  it("names where to look: Sedna for a Sedna message, the mail app or address for an email", () => {
    const where = (body) => {
      const card = bareMount(MercbotDraftCard, { message: { ...DRAFT, body: { ...DRAFT.body, unsure: true, ...body } }, onSettle: () => {} });
      const said = card.setup.unsureNote;
      card.unmount();
      return said;
    };
    expect(where({ sedna: true, via: "Sedna" })).toBe("It isn't known whether the last try went: check Sent in Sedna before you press Send again.");
    expect(where({ via: "Gmail", from: "pat@example.com" })).toBe("It isn't known whether the last try went: check Sent in Gmail before you press Send again.");
    expect(where({ via: "", from: "pat@example.com" })).toBe("It isn't known whether the last try went: check Sent in pat@example.com before you press Send again.");
  });
});

// A Send that may have gone (bots_draft_send_unsure) leaves the card pending on the server, marked `unsure`; the page
// marks the card it shows the same way at once, so its note says where to look before Send is pressed again, and what
// the person typed on it stays.
const chatRoutes = vi.hoisted(() => ({ settleDraft: vi.fn() }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: chatRoutes }));
const { useChatActions } = await import("../../src/components/mercbot/useChatActions.js");
const UNSURE = Object.assign(new Error("Gmail didn't answer in time, so it isn't known whether this was done. Look in Gmail before trying again."), {
  status: 502, code: "bots_draft_send_unsure"
});

describe("a draft's Send that may have gone", () => {
  it("marks the card it was pressed on as unsure, and says the server's words", async () => {
    const replaced = [];
    const failures = [];
    const { settleDraft } = useChatActions({
      currentChat: ref({ id: "9", people: [], bots: [] }),
      store: { messagesByChat: ref({}), updateChat: () => {}, appendMessages: () => {}, replaceMessage: (chatId, message) => replaced.push([chatId, message]), removeMessage: () => {} },
      work: { playMood: () => {}, requestReply: async () => {} },
      reportFailure: (text) => failures.push(text),
      notify: () => {},
      openAddBots: () => {},
      me: () => "1"
    });
    chatRoutes.settleDraft.mockRejectedValueOnce(UNSURE);
    const failed = [];
    await settleDraft({ message: DRAFT, answer: { action: "send", text: "See you at seven." }, onFail: () => failed.push("41") });
    expect([replaced, failures, failed]).toEqual([[["9", { ...DRAFT, body: { ...DRAFT.body, unsure: true } }]], [UNSURE.message], ["41"]]);
  });

  it("shows the card's note once its message is marked, keeping what was typed on it", async () => {
    const shown = reactive({ message: DRAFT });
    const card = bareMountChild(MercbotDraftCard, () => ({ message: shown.message, onSettle: () => {} }));
    card.state().text = "See you at seven.";
    const before = card.state().unsure;
    shown.message = { ...DRAFT, body: { ...DRAFT.body, unsure: true } };
    await nextTick();
    expect([before, card.state().unsure, card.state().text]).toEqual([false, true, "See you at seven."]);
    card.unmount();
  });
});

// The person, 18 Dec: a draft from the home's Gmail showed only its address, so it read as their own mailbox.
describe("a draft from a connected mailbox", () => {
  // The owner, 20 Dec 2026: in words, without the address unless two would read the same, and the person's own as
  // shared with the home (bug 106).
  it("says whose mailbox it goes from in words: the home's, by who connected it, or the person's own, which the home shares", () => {
    const via = (mailbox) => {
      const card = bareMount(MercbotDraftCard, { message: { ...DRAFT, body: { ...DRAFT.body, from: mailbox.address, via: "Gmail", mailbox } }, onSettle: () => {} });
      const said = card.setup.via;
      card.unmount();
      return said;
    };
    expect([
      via({ app: "Gmail", address: "office@example.org", mine: false, connectedBy: "Tony" }),
      via({ app: "Gmail", address: "pat@example.org", mine: true })
    ,
      via({ app: "Gmail", address: "home@example.org", mine: false, connectedBy: "Tony", tellApart: "home" })
    ]).toEqual(["the home's Gmail Tony connected", "your Gmail, which the home shares", "the home's Gmail Tony connected (home)"]);
  });

  // The card is the chat's: someone else in the room sees whose own mailbox it is by name, never "your".
  it("names the person it's for when someone else looks at a draft from that person's own mailbox", () => {
    const mailbox = { app: "Gmail", address: "pat@example.org", mine: true };
    const card = bareMount(MercbotDraftCard, { message: { ...DRAFT, body: { ...DRAFT.body, from: mailbox.address, via: "Gmail", mailbox } }, waitingFor: "Pat", onSettle: () => {} });
    expect(card.setup.via).toBe("Pat's Gmail, which the home shares");
    card.unmount();
  });
});
