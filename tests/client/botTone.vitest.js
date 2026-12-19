import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { elements, rendered, textOf } from "./ssrRendered.js";

// A bot's card's Tone: "Same as the home (<the home's level>)" or one of the five levels for this bot alone, which the
// home's owners choose (the bot's update, { tone: "home" | level }) once at a time, the server's words shown under it
// when it refuses; everyone else reads it, and that only owners change it. The home's tone and the bot's update are
// stand-in routes that note what they're sent and answer as the server's contract says.
const server = vi.hoisted(() => ({ homeTone: "playful", canChange: true, sent: [], refuse: null, hold: null }));
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: async (url, { method = "GET", body } = {}) => {
      if (url === "/api/w/rossi/home-tone" && method === "GET") return { tone: server.homeTone, canChange: server.canChange };
      if (url !== "/api/w/rossi/bots/7" || method !== "PATCH") throw new Error(`Not a stand-in route: ${method} ${url}`);
      server.sent.push(body);
      if (server.hold) await server.hold;
      if (server.refuse) throw server.refuse;
      const tone = body.tone === "home" ? null : body.tone;
      return { bot: { ...CHEF, tone, toneEffective: tone || server.homeTone } };
    }
  }
}));
const { default: MercbotBotTone } = await import("../../src/components/mercbot/MercbotBotTone.vue");

const CHEF = { id: "7", name: "Chef", tone: null, toneEffective: "playful", archivedAt: null };

beforeEach(() => {
  setCurrentHome("rossi");
  Object.assign(server, { homeTone: "playful", canChange: true, sent: [], refuse: null, hold: null });
});

/** Chef's Tone after the home's tone is read, and after `drive` did what the person would. */
const toneOf = (bot = CHEF, drive = () => {}, listeners = {}) => rendered(MercbotBotTone, { bot, ...listeners }, async (setup) => {
  await setup.homeTone.load();
  await drive(setup);
});
// The select's button, named by its label and described by the value it shows (MercbotSettingsSelect.vue).
const selectOf = (html) => elements(html, /class="mb-select"/u)[0] || null;
const valueOf = (html) => textOf(/class="mb-select__value"[^>]*>([^<]*)</u.exec(html)?.[1]);

describe("a bot's tone on its card", () => {
  it("offers an owner the home's tone, named with its level, then the five levels", async () => {
    const { setup } = await toneOf();
    expect(setup.options.map((option) => option.label)).toEqual([
      "Same as the home (Slightly playful)", "Serious", "Serious but balanced", "Neutral", "Slightly playful", "Very playful"
    ]);
  });

  it("names its choice for a screen reader by the bot and says what it is set to", async () => {
    const { html } = await toneOf();
    const select = selectOf(html);
    const described = new RegExp(`id="${select["aria-describedby"]}"[^>]*>([^<]*)<`, "u").exec(html)?.[1];
    expect([select.type, select["aria-label"], textOf(described)]).toEqual(["button", "Chef's tone", "Same as the home (Slightly playful)"]);
  });

  it("shows a bot with its own tone at that level, and what it means", async () => {
    const { html, text } = await toneOf({ ...CHEF, tone: "serious", toneEffective: "serious" });
    expect([valueOf(html), text.includes("Clearly no jokes.")]).toEqual(["Serious", true]);
  });

  it("says what the level means under the choice, not beside it", async () => {
    const { text } = await toneOf({ ...CHEF, tone: "serious", toneEffective: "serious" });
    expect(text.slice(0, 30)).toBe("Tone Serious Clearly no jokes.");
  });

  it("says what a read-only level means under its name", async () => {
    server.canChange = false;
    const { text } = await toneOf({ ...CHEF, tone: "serious", toneEffective: "serious" });
    expect(text.slice(0, 30)).toBe("Tone Serious Clearly no jokes.");
  });

  it("gives the bot its own level, and passes the bot as kept to its card", async () => {
    const changed = [];
    await toneOf(CHEF, (setup) => setup.choose("very_playful"), { onChanged: (bot) => changed.push(bot) });
    expect([server.sent, changed.map((bot) => [bot.tone, bot.toneEffective])]).toEqual([[{ tone: "very_playful" }], [["very_playful", "very_playful"]]]);
  });

  it("puts a bot with its own level back on the home's", async () => {
    const changed = [];
    await toneOf({ ...CHEF, tone: "serious" }, (setup) => setup.choose("home"), { onChanged: (bot) => changed.push(bot) });
    expect([server.sent, changed.map((bot) => bot.tone)]).toEqual([[{ tone: "home" }], [null]]);
  });

  it("sends a choice once, saying it saves, while a second waits for nothing", async () => {
    server.hold = new Promise(() => {});
    const { html } = await toneOf(CHEF, (setup) => {
      setup.choose("serious");
      setup.choose("neutral");
    });
    expect([server.sent, valueOf(html), textOf(/role="status"[^>]*>([^<]*)</u.exec(html)?.[1])]).toEqual([[{ tone: "serious" }], "Serious", "Saving…"]);
  });

  it("shows the server's words where it refused, and the choice kept before", async () => {
    server.refuse = Object.assign(new Error("Only the home's owners can change a bot's tone."), { status: 403, code: "bots_tone_forbidden" });
    const { html } = await toneOf(CHEF, (setup) => setup.choose("serious"));
    expect([textOf(/role="alert"[^>]*>([^<]*)</u.exec(html)?.[1]), valueOf(html)]).toEqual(["Only the home's owners can change a bot's tone.", "Same as the home (Slightly playful)"]);
  });

  it("shows anyone but an owner the bot's tone, read-only, and that only owners change it", async () => {
    server.canChange = false;
    const { html, text } = await toneOf();
    expect([selectOf(html), textOf(/data-bot-tone[^>]*>([^<]*)</u.exec(html)?.[1]), text.includes("Only the home's owners change it.")])
      .toEqual([null, "Same as the home (Slightly playful)", true]);
  });

  it("is read-only on a bot that has left the home", async () => {
    const { html } = await toneOf({ ...CHEF, archivedAt: "2026-12-01T10:00:00.000Z" });
    expect(selectOf(html)).toBe(null);
  });

  it("says the tone never makes chats inside apps more playful than Neutral", async () => {
    const { text } = await toneOf();
    expect(text).toContain("Chats inside apps stay calm: never more playful than Neutral.");
  });
});
