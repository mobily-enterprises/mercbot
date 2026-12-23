import { describe, expect, it } from "vitest";
import MercbotStatusLine from "../../src/components/mercbot/MercbotStatusLine.vue";
import { workingFaces } from "../../src/components/mercbot/messageAuthors.js";
import { rendered } from "./ssrRendered.js";

// A bot another bot asked (O22) works from outside the asking chat, yet its steps show on that chat's status line: the
// line draws its own face, named as the timeline names its lines, "Learner, asked by Chef" (the asking bot's current
// name while the chat or the home has it, else the name it had then), and plainly once it is in the chat.

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const LEARNER = { id: "12", name: "Learner", color: "#6A1B9A", shape: "storm", archivedAt: null };
const KITCHEN = { id: "4", bots: [CHEF], people: [] };

describe("the faces on a chat's status line", () => {
  it("draws an asked bot not in the chat with its own face, named with the bot that asked it", () => {
    const faces = workingFaces(KITCHEN, ["12"], { asked: { 12: { botId: "7", name: "Old Chef" } }, bots: [LEARNER] });
    expect(faces).toEqual([{ id: "12", name: "Learner, asked by Chef", color: "#6A1B9A", shape: "storm", archivedAt: null, asked: true }]);
  });

  it("keeps the asking bot's name it had then once that bot has gone, and the chat's own bots as they are", () => {
    const faces = workingFaces(KITCHEN, ["7", "12"], { asked: { 12: { botId: "99", name: "Scout" } }, bots: [LEARNER] });
    expect(faces.map((face) => face.name)).toEqual(["Chef", "Learner, asked by Scout"]);
  });

  it("names a bot that has since joined the chat as itself alone", () => {
    const joined = { ...KITCHEN, bots: [CHEF, { chatBotId: "120", botId: "12", name: "Learner", color: "#6A1B9A", shape: "storm", archived: false }] };
    expect(workingFaces(joined, ["12"], { asked: { 12: { botId: "7", name: "Chef" } }, bots: [LEARNER] }).map((face) => face.name)).toEqual(["Learner"]);
  });
});

describe("the status line of an asked bot working alone", () => {
  it("shows its face and its name with the bot that asked it beside its step", async () => {
    const face = workingFaces(KITCHEN, ["12"], { asked: { 12: { botId: "7", name: "Chef" } }, bots: [LEARNER] })[0];
    const { html } = await rendered(MercbotStatusLine, { status: "Reading the brief", faces: [face] });
    expect(/class="mb-status__name">([^<]*)</u.exec(html)?.[1]).toBe("Learner, asked by Chef");
    expect(/class="mb-status__text">([^<]*)</u.exec(html)?.[1]).toBe("Reading the brief");
    expect(html, "its own face").toContain('fill="#6A1B9A"');
  });

  it("names no one beside the step of the chat's own bot", async () => {
    const { html, text } = await rendered(MercbotStatusLine, { status: "Reading the brief", faces: workingFaces(KITCHEN, ["7"]) });
    expect([html.includes("mb-status__name"), text.includes("Chef")]).toEqual([false, false]);
  });
});
