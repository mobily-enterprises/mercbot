import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered, wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A draft the bot wrote for the person to send (the chat's draft card): once settled it folds into one line saying what
// became of it; a discarded one says it wasn't sent. Send settles it with what the card holds then (a mail's subject
// only for a mail), never with no words; Needs approval's Manage rules asks the shell for the rules. Its menu is drawn in
// place, as it is once open.
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h } = await import("vue");
  return { VMenu: defineComponent({ name: "VMenu", setup: (_props, { slots }) => () => h("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()]) }) };
});
const { default: MercbotDraftCard } = await import("../../src/components/mercbot/MercbotDraftCard.vue");

const MAIL = { id: "41", kind: "draft", body: { status: "pending", from: "anna@example.com", subject: "Tiles", to: "ben@example.com", cc: "", via: "Gmail", text: "See you at six." } };
const MESSAGE = { id: "42", kind: "draft", body: { status: "pending", to: "Ben", via: "Signal", text: "See you at six." } };
const settled = (base, body) => ({ ...base, body: { ...base.body, ...body } });
/** The folded line's words. */
const folded = async (message) => wordsIn((await rendered(MercbotDraftCard, { message })).html, /^<button[^>]*class="mb-draft__fold"/u);

describe("a settled draft's folded line", () => {
  it("says an email went", async () => {
    expect(await folded(settled(MAIL, { status: "sent" }))).toEqual(["Mail Sent email · ben@example.com"]);
  });

  it("says a Sedna message went from Sedna", async () => {
    expect(await folded(settled(MAIL, { status: "sent", sedna: { team: "Ops", files: [] } }))).toEqual(["Sedna Sent from Sedna · ben@example.com"]);
  });

  it("says one sent on the person's OK", async () => {
    expect(await folded(settled(MAIL, { status: "send" }))).toEqual(["Mail Sent on your OK · ben@example.com"]);
  });

  it("says one still sending", async () => {
    expect(await folded(settled(MESSAGE, { status: "sending" }))).toEqual(["Message Sending · Ben"]);
  });

  it("says a discarded draft wasn't sent, unfolded", async () => {
    const { html } = await rendered(MercbotDraftCard, { message: settled(MAIL, { status: "discarded" }) });
    expect([wordsIn(html, /^<p class="mb-draft__head"/u), html.includes("mb-draft__fold")]).toEqual([["Mail · Discarded, not sent"], false]);
  });
});

describe("a draft's Send", () => {
  /** The card for `message` with `edit` made to its fields, Send pressed: what it settled with. */
  function sent(message, edit) {
    const answers = [];
    const card = bareMount(MercbotDraftCard, { message, onSettle: (answer) => answers.push(answer) });
    Object.assign(card.setup, edit);
    card.setup.send();
    card.unmount();
    return answers;
  }

  it("settles a mail with its words, To, Cc and Subject as edited", () => {
    expect(sent(MAIL, { text: "See you at seven.", to: "ben@example.org", cc: "cara@example.com", subject: "Tiles, again" })).toEqual([
      { action: "send", text: "See you at seven.", to: "ben@example.org", cc: "cara@example.com", subject: "Tiles, again" }
    ]);
  });

  it("settles a message that isn't a mail with no subject", () => {
    expect(sent(MESSAGE, { text: "See you at seven.", to: "Ben R." })).toEqual([{ action: "send", text: "See you at seven.", to: "Ben R.", cc: "" }]);
  });

  it("settles nothing with no words", () => {
    expect(sent(MAIL, { text: "   " })).toEqual([]);
  });
});

describe("a draft's Needs approval", () => {
  it("asks the shell for the rules with Manage rules", async () => {
    const asked = [];
    const { drawn } = await renderedWithPresses(MercbotDraftCard, { message: MAIL, onSettle: () => {}, onManageRules: () => asked.push("manage-rules") });
    const items = drawn.filter((each) => each.name === "VListItem");
    items.find((item) => item.props.title === "Manage rules").given.onClick();
    expect([items.map((item) => [item.props.title, item.props.disabled]), asked]).toEqual([[["Needs approval", true], ["Manage rules", false]], ["manage-rules"]]);
  });
});
