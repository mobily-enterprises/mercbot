import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { PLACE_ALERT, elements, rendered, textOf } from "./ssrRendered.js";

// Settings → General's Tone: the home's owners choose one of five levels as a radio group, Neutral the default, kept as
// soon as it's chosen and once at a time, the server's words shown under it when it refuses; everyone else reads the
// level and that only owners change it. The home's route (GET and PATCH /api/w/<home>/home-tone) is a stand-in that
// notes what it's sent and answers as the server's contract says.
// `readRefusal`, when set, is the GET's failure, shaped as JSKIT's HTTP client throws it.
// `homeTones`, when set, is each home's own tone; `readHold` holds the GET until it resolves.
const server = vi.hoisted(() => ({ tone: "neutral", canChange: true, sent: [], refuse: null, hold: null, readRefusal: null, homeTones: null, readHold: null }));
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: async (url, { method = "GET", body } = {}) => {
      if (!/^\/api\/w\/[a-z]+\/home-tone$/u.test(url)) throw new Error(`Not a stand-in route: ${url}`);
      if (method === "GET" && server.readRefusal) throw server.readRefusal;
      if (method === "GET" && server.readHold) await server.readHold;
      if (method === "GET") return { tone: server.homeTones?.[url.split("/")[3]] ?? server.tone, canChange: server.canChange };
      server.sent.push(body);
      if (server.hold) await server.hold;
      if (server.refuse) throw server.refuse;
      server.tone = body.tone;
      return { tone: body.tone };
    }
  }
}));
const { default: MercbotHomeTone } = await import("../../src/components/mercbot/MercbotHomeTone.vue");
const { TONES, TONE_NOTE, useHomeTone } = await import("../../src/components/mercbot/homeTone.js");

beforeEach(() => {
  setCurrentHome("rossi");
  Object.assign(server, { tone: "neutral", canChange: true, sent: [], refuse: null, hold: null, readRefusal: null, homeTones: null, readHold: null });
});

/** The section after its read, and after `drive` did what the person would. */
const toneSection = (drive = () => {}) => rendered(MercbotHomeTone, {}, async (setup) => {
  await setup.load();
  await drive(setup);
});
const radios = (html) => elements(html, /<input[^>]*type="radio"/u);
const checkedValue = (html) => radios(html).find((radio) => "checked" in radio)?.value ?? null;

describe("the home's tone in Settings", () => {
  it("offers an owner the five levels as one radio group named by its title, with what each means", async () => {
    const { html, text } = await toneSection();
    const [group] = elements(html, /role="radiogroup"/u);
    expect([group["aria-labelledby"], textOf(/id="mb-home-tone-title"[^>]*>([^<]*)</u.exec(html)?.[1])]).toEqual(["mb-home-tone-title", "Tone"]);
    expect(radios(html).map((radio) => radio.value)).toEqual(["serious", "balanced", "neutral", "playful", "very_playful"]);
    for (const tone of TONES) expect(text).toContain(tone.hint);
  });

  it("marks Neutral as the default, chosen until an owner picks another", async () => {
    const { html } = await toneSection();
    const defaults = [...html.matchAll(/<label[^>]*>([\s\S]*?)<\/label>/gu)].map(([, inside]) => textOf(inside)).filter((words) => words.includes("Default"));
    expect([checkedValue(html), defaults]).toEqual(["neutral", ["Neutral · Default Neither serious nor silly, fine with both."]]);
  });

  it("has its radios share one name, so the browser moves through them with the arrow keys", async () => {
    const { html } = await toneSection();
    const names = new Set(radios(html).map((radio) => radio.name));
    expect([names.size, [...names][0].length > 0]).toEqual([1, true]);
  });

  it("keeps the level an owner chooses, and shows it chosen", async () => {
    const told = [];
    const { html } = await rendered(MercbotHomeTone, { onNotify: (words) => told.push(words) }, async (setup) => {
      await setup.load();
      await setup.pick("playful");
    });
    expect([server.sent, checkedValue(html), told]).toEqual([[{ tone: "playful" }], "playful", ["Your bots' tone is now Slightly playful"]]);
  });

  it("sends a choice once, saying it saves, while a second waits for nothing", async () => {
    let release = () => {};
    server.hold = new Promise((resolve) => { release = resolve; });
    let during = null;
    await toneSection(async (setup) => {
      const first = setup.pick("serious");
      setup.pick("very_playful");
      during = { saving: setup.saving, sent: server.sent.length };
      release();
      await first;
    });
    expect([during, server.sent]).toEqual([{ saving: "serious", sent: 1 }, [{ tone: "serious" }]]);
  });

  it("shows the level saving as chosen, read-only and busy, with Saving…", async () => {
    server.hold = new Promise(() => {});
    const { html } = await toneSection((setup) => { setup.pick("balanced"); });
    const [group] = elements(html, /role="radiogroup"/u);
    expect([checkedValue(html), group["aria-busy"], group["aria-readonly"], textOf(/role="status"[^>]*>([^<]*)</u.exec(html)?.[1])])
      .toEqual(["balanced", "true", "true", "Saving…"]);
  });

  it("shows the server's words where it refused, and the level kept before", async () => {
    server.refuse = Object.assign(new Error("Only the home's owners can change its tone."), { status: 403, code: "homes_tone_forbidden" });
    const { html } = await toneSection((setup) => setup.pick("very_playful"));
    expect([textOf(/role="alert"[^>]*>([^<]*)</u.exec(html)?.[1]), checkedValue(html)]).toEqual(["Only the home's owners can change its tone.", "neutral"]);
  });

  it("says the tone never makes chats inside apps more playful than Neutral", async () => {
    const { text } = await toneSection();
    expect(TONE_NOTE).toBe("Chats inside apps stay calm: never more playful than Neutral.");
    expect(text).toContain(TONE_NOTE);
  });

  it("shows anyone but an owner the level, read-only, and that only owners change it", async () => {
    Object.assign(server, { tone: "playful", canChange: false });
    const { html, text } = await toneSection();
    expect([radios(html).length, textOf(/data-home-tone[^>]*>([\s\S]*?)<\/div>/u.exec(html)?.[1]), text.includes("Only the home's owners change it.")])
      .toEqual([0, "Slightly playful The occasional joke, emojis welcome.", true]);
  });

  // The server's refusal of the read, as JSKIT's client throws it (buildHttpError): its words, status and code.
  it("says in place, with Try again, the server's words when it refuses to read the tone", async () => {
    server.readRefusal = Object.assign(new Error("Workspace not found."), { status: 404, code: "workspaces.workspace.notFound" });
    // A home whose tone this page hasn't read before (the tone a page has read is shared, and kept, homeTone.js).
    setCurrentHome("bruni");
    const { html, text } = await toneSection();
    expect([PLACE_ALERT.test(html), text]).toEqual([true, "Tone Workspace not found. Try again"]);
  });

  it("reads a home's own tone while another home's read is still on its way", async () => {
    let release = () => {};
    server.readHold = new Promise((resolve) => { release = resolve; });
    server.homeTones = { verdi: "serious", neri: "playful" };
    setCurrentHome("verdi");
    const first = useHomeTone().load();
    setCurrentHome("neri");
    const neri = useHomeTone();
    const second = neri.load();
    release();
    await Promise.all([first, second]);
    expect(neri.tone.value).toBe("playful");
  });
});
