import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { buttonNamed, elements, textOf, wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A chat's timeline (MercbotTimeline.vue) as each of its own lines and cards shows: the time stamp after a long gap, a
// bot's command line opened to its scripts (D-47), the question card picking several answers, the Before/After of a
// change to approve (D-95), the secure form's card (D16) and an app's Connect card. Rendered as the server renders a
// page; a press is the listener the timeline gives its pill. The block list and the app cards are stand-ins.
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: () => false }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const CHAT = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [ANNA, BEN], bots: [CHEF] };

let next = 0;
const card = (kind, body, extra = {}) => ({ id: String(++next), kind, role: "bot", authorUserId: null, authorBotId: "7", body, createdAt: "2026-11-22T10:00:00.000Z", ...extra });
const said = (text, createdAt) => ({ id: String(++next), kind: "text", role: "user", authorUserId: "1", authorBotId: null, body: { text }, createdAt });

beforeEach(() => setCurrentHome("rossi"));
afterEach(() => vi.useRealTimers());

/** The timeline for Anna (person 1), after `drive` did with its state what she would, and its drawn pills. */
const timeline = (messages, { drive, ...props } = {}) => renderedWithPresses(MercbotTimeline, { me: "1", chat: CHAT, messages, ...props }, { drive });

/** One item's part of the timeline, by its id. */
function item(html, id) {
  const start = html.indexOf(`data-message-id="${id}"`);
  const end = html.indexOf("data-message-id=", start + 1);
  return start === -1 ? "" : html.slice(start, end === -1 ? undefined : end);
}
/** The words of a pre, its lines as they show. */
const preLines = (part) => [...part.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gu)].map(([, inner]) => inner.replace(/<[^>]*>/gu, ""));

describe("the time stamp above a message after a gap", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-22T12:00:00.000Z"));
  });

  it("goes above a message that comes 20 minutes or more after the one before, never 19", async () => {
    const first = said("Oak or walnut?", "2026-11-22T10:00:00.000Z");
    const soon = said("Or pine?", "2026-11-22T10:19:00.000Z");
    const later = said("Pine it is.", "2026-11-22T10:39:00.000Z");
    const { html } = await timeline([first, soon, later]);
    expect(item(html, `stamp-${soon.id}`)).toBe("");
    expect(wordsIn(item(html, `stamp-${later.id}`), /class="mb-timeline__centred"/u)).toEqual(["Today 10:39 AM"]);
    expect(html.match(/data-message-id="stamp-/gu)).toHaveLength(1);
  });

  it("says Today, Yesterday, or else the weekday, with the time", async () => {
    const at = (iso) => card("timestamp", { at: iso }, { role: "system", authorBotId: null, createdAt: null });
    const today = at("2026-11-22T10:05:00.000Z");
    const yesterday = at("2026-11-21T10:05:00.000Z");
    const older = at("2026-11-19T10:05:00.000Z");
    const { html } = await timeline([today, yesterday, older]);
    expect([today, yesterday, older].map((stamp) => wordsIn(item(html, stamp.id), /class="mb-timeline__centred"/u)[0]))
      .toEqual(["Today 10:05 AM", "Yesterday 10:05 AM", "Thursday 10:05 AM"]);
  });
});

describe("a bot's command line (D-47)", () => {
  const ran = card("event", {
    text: "Ran 2 commands",
    commands: [
      { why: "List the files", script: "ls", output: "notes.txt", exitCode: 0 },
      { why: "Read the plan", script: "cat plan.txt", output: "No such file", exitCode: 2 }
    ]
  });
  const older = card("event", { text: "Ran a command", command: { why: "Check the disk", script: "df -h", output: "" } });
  const toggle = (part) => elements(part, /class="mb-command__toggle"/u)[0];

  it("is closed until opened, its scripts hidden", async () => {
    const { html } = await timeline([ran]);
    expect([toggle(item(html, ran.id))["aria-expanded"], preLines(item(html, ran.id))]).toEqual(["false", []]);
  });

  it("opens to each script with its reason, its output and the exit code of one that failed", async () => {
    const { html } = await timeline([ran], { drive: (setup) => setup.toggleCommand(ran.id) });
    expect(toggle(item(html, ran.id))["aria-expanded"]).toBe("true");
    expect(preLines(item(html, ran.id))).toEqual(["List the files\nls\n\nnotes.txt", "Read the plan (exit 2)\ncat plan.txt\n\nNo such file"]);
  });

  it("closes again on a second press", async () => {
    const { html } = await timeline([ran], { drive: (setup) => { setup.toggleCommand(ran.id); setup.toggleCommand(ran.id); } });
    expect([toggle(item(html, ran.id))["aria-expanded"], preLines(item(html, ran.id))]).toEqual(["false", []]);
  });

  it("reads a line saved before commands were grouped, with its one command, as a list of one", async () => {
    const { html } = await timeline([older], { drive: (setup) => setup.toggleCommand(older.id) });
    expect(preLines(item(html, older.id))).toEqual(["Check the disk\ndf -h"]);
  });
});

describe("a question card picking several answers", () => {
  const days = () => card("choice", { question: "Which days?", options: ["Monday", "Tuesday", "Wednesday"], multi: true });
  /** Each option's words and whether it reads as picked. */
  const options = (part) => [...part.matchAll(/<button[^>]*class="mb-choice__option[^"]*"[^>]*>([\s\S]*?)<\/button>/gu)]
    .map(([tag, inner]) => [textOf(inner), /aria-pressed="true"/u.test(tag) ? "picked" : "not picked"]);
  const done = (html) => buttonNamed(html, "Done");

  it("keeps Done unavailable until an answer is picked", async () => {
    const question = days();
    const { html } = await timeline([question]);
    expect("disabled" in done(html)).toBe(true);
    expect(options(item(html, question.id))).toEqual([["A Monday", "not picked"], ["B Tuesday", "not picked"], ["C Wednesday", "not picked"]]);
  });

  it("picks each option pressed, and unpicks one pressed again", async () => {
    const question = days();
    const { html } = await timeline([question], {
      drive: (setup) => ["Monday", "Tuesday", "Monday"].forEach((option) => setup.clickOption(question, option))
    });
    expect(options(item(html, question.id))).toEqual([["A Monday", "not picked"], ["B Tuesday", "picked"], ["C Wednesday", "not picked"]]);
    expect("disabled" in done(html)).toBe(false);
  });

  it("answers with the options picked when Done is pressed", async () => {
    const question = days();
    const answers = [];
    const { drawn } = await timeline([question], {
      onAnswer: (answer) => answers.push(answer),
      drive: (setup) => ["Wednesday", "Monday"].forEach((option) => setup.clickOption(question, option))
    });
    expect(answers, "nothing answered by picking").toEqual([]);
    pressOf(drawn, "MercbotPill", "Done")();
    expect(answers).toEqual([{ message: question, selected: ["Wednesday", "Monday"] }]);
  });

  it("offers its own answer as the next letter while it's open, and no longer once answered", async () => {
    const open = card("choice", { question: "Which wood?", options: ["Oak", "Walnut"], openOption: "Something else" });
    const answered = card("choice", { question: "Which wood?", options: ["Oak", "Walnut"], openOption: "Something else", chosen: "Oak" });
    const { html } = await timeline([open, answered]);
    expect(options(item(html, open.id)).map(([words]) => words)).toEqual(["A Oak", "B Walnut", "C Something else"]);
    expect(options(item(html, answered.id)).map(([words]) => words)).toEqual(["A Oak"]);
  });
});

describe("a bot's name offered on a card", () => {
  it("is chosen as the name, never sent as the card's answer", async () => {
    const naming = card("choice", { question: "What should I be called?", options: ["Juniper", "Basil"], purpose: "bot-name" });
    const chosen = [];
    const answers = [];
    await timeline([naming], {
      onChoose: (name) => chosen.push(name),
      onAnswer: (answer) => answers.push(answer),
      drive: (setup) => setup.clickOption(naming, "Basil")
    });
    expect([chosen, answers]).toEqual([["Basil"], []]);
  });
});

describe("a change the person approves (D-95)", () => {
  it("shows the text as it is and as it would be, None for an empty side", async () => {
    const change = card("choice", { question: "Change Chef's instructions?", options: ["Yes", "No"], change: { before: "", after: "Be brief." } });
    const { html } = await timeline([change]);
    expect(wordsIn(item(html, change.id), /class="mb-choice__change-(label|text)/u)).toEqual(["Before", "None", "After", "Be brief."]);
  });
});

describe("a secure form's card (D16)", () => {
  /** The card's title and status, and whether it offers Open. */
  const secureCard = async (body, me = "1") => {
    const form = card("secure_form", { site: "ikea.com", form: "login", status: "pending", ...body });
    const { html } = await timeline([form], { me });
    const part = item(html, form.id);
    return [...wordsIn(part, /class="mb-secure-card__(title|status)"/u), buttonNamed(part, "Open") ? "Open" : "no Open"];
  };

  it("asks for a sign-in, saying the bot never sees what's typed, with Open", async () => {
    expect(await secureCard({})).toEqual(["Sign in to ikea.com", "Your bot never sees what you type", "Open"]);
  });

  it("asks for a code by its site", async () => {
    expect(await secureCard({ form: "code" })).toEqual(["Code for ikea.com", "Your bot never sees what you type", "Open"]);
  });

  it("says it was submitted, with no Open", async () => {
    expect(await secureCard({ status: "submitted" })).toEqual(["Sign in to ikea.com", "Submitted ✓", "no Open"]);
  });

  it("says it was closed, with no Open", async () => {
    expect(await secureCard({ status: "closed" })).toEqual(["Sign in to ikea.com", "Closed", "no Open"]);
  });

  it("says whom it waits for to anyone else, with no Open", async () => {
    expect(await secureCard({ for: { id: "2", name: "Ben" } })).toEqual(["Sign in to ikea.com", "Waiting for Ben", "no Open"]);
  });
});

describe("an app's Connect card", () => {
  const connectCard = (body) => card("connect", { app: "Gmail", subtitle: "Read and send your mail", footnote: "You can disconnect it at any time.", ...body });

  it("says Connected, with no button, once the app is connected from it", async () => {
    const connected = connectCard({ status: "connected", button: "Connect Gmail" });
    const { html } = await timeline([connected]);
    const part = item(html, connected.id);
    expect(wordsIn(part, /class="mb-connect__done"/u)).toEqual(["Connected"]);
    expect(elements(part, /<button/u)).toEqual([]);
  });

  // Bug 88: signed in while its bot was still busy in the chat, the card said Connect until that reply ended.
  it("says Connected, with no button, once signed in from it while its bot is still busy in the chat", async () => {
    const signedIn = connectCard({ status: "connecting", signedIn: true });
    const { html } = await timeline([signedIn]);
    const part = item(html, signedIn.id);
    expect(wordsIn(part, /class="mb-connect__done"/u)).toEqual(["Connected"]);
    expect(elements(part, /<button/u)).toEqual([]);
  });

  it("names its button Connect when the bot gave it no name, and connects with it", async () => {
    const asked = connectCard({});
    const connects = [];
    const { html, drawn } = await timeline([asked], { onConnect: (message) => connects.push(message) });
    expect(wordsIn(item(html, asked.id), /class="mb-connect__done"/u)).toEqual([]);
    expect(buttonNamed(item(html, asked.id), "Connect")).not.toBe(null);
    pressOf(drawn, "MercbotPill", "Connect")();
    expect(connects).toEqual([asked]);
  });
});
