import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// The details panel's frame (MercbotDetailsPanel.vue): a member's card opened beside a chat has an arrow back to the
// chat's details in place of Close; and what the card asks of a bot (rename, archive, bring back, open Settings) goes to
// the shell as its commands, for that bot. The card is a stand-in that draws nothing, so its asks are pressed here.
vi.mock("../../src/components/mercbot/MercbotMemberCard.vue", async () => {
  const { defineComponent } = await import("vue");
  return { default: defineComponent({ name: "MercbotMemberCard", render: () => null }) };
});
vi.mock("../../src/components/mercbot/MercbotChatDetails.vue", () => ({ default: { render: () => null } }));
const { default: MercbotDetailsPanel } = await import("../../src/components/mercbot/MercbotDetailsPanel.vue");

const CHEF = { kind: "bot", bot: { id: 7, name: "Chef" } };

/** The panel with Chef's card, `back` or not: what it drew and each thing it told the shell. */
async function panel(back) {
  const told = [];
  const { drawn } = await renderedWithPresses(MercbotDetailsPanel, {
    width: 360, member: CHEF, back,
    onBack: () => told.push(["back"]), onClose: () => told.push(["close"]), onCommand: (command) => told.push(["command", command])
  });
  return { drawn, told };
}
const topButtons = (drawn) => drawn.filter((each) => each.name === "MercbotIconButton").map((each) => each.props.label);
const card = (drawn, event) => pressOf(drawn, "MercbotMemberCard", undefined, event);

describe("the details panel's top", () => {
  it("has Back to chat details, which goes back, for a card opened beside a chat", async () => {
    const { drawn, told } = await panel(true);
    pressOf(drawn, "MercbotIconButton", "Back to chat details")();
    expect([topButtons(drawn), told]).toEqual([["Back to chat details"], [["back"]]]);
  });

  it("has Close details, which closes, otherwise", async () => {
    const { drawn, told } = await panel(false);
    pressOf(drawn, "MercbotIconButton", "Close details")();
    expect([topButtons(drawn), told]).toEqual([["Close details"], [["close"]]]);
  });
});

describe("what a bot's card asks of the shell", () => {
  it("renames the bot as the renameBot command, with its id as a string", async () => {
    const { drawn, told } = await panel(false);
    card(drawn, "onRename")("Sous-chef");
    expect(told).toEqual([["command", { name: "renameBot", args: { botId: "7", name: "Sous-chef" } }]]);
  });

  it("archives the bot as the archiveBot command", async () => {
    const { drawn, told } = await panel(false);
    card(drawn, "onArchiveBot")(CHEF.bot);
    expect(told).toEqual([["command", { name: "archiveBot", args: { botId: "7" } }]]);
  });

  it("brings the bot back as the unarchiveBot command", async () => {
    const { drawn, told } = await panel(false);
    card(drawn, "onUnarchiveBot")(CHEF.bot);
    expect(told).toEqual([["command", { name: "unarchiveBot", args: { botId: "7" } }]]);
  });

  it("opens a Settings section named alone as openSettings with that section", async () => {
    const { drawn, told } = await panel(false);
    card(drawn, "onOpenSettings")("general");
    expect(told).toEqual([["command", { name: "openSettings", args: { section: "general" } }]]);
  });

  it("opens Settings as the card asked, with what it gave beside the section", async () => {
    const { drawn, told } = await panel(false);
    card(drawn, "onOpenSettings")({ section: "recurring-tasks", bot: "7" });
    expect(told).toEqual([["command", { name: "openSettings", args: { section: "recurring-tasks", bot: "7" } }]]);
  });
});
