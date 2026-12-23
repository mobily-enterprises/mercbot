import assert from "node:assert/strict";
import test from "node:test";
import { buildAssistantTools, readHelpPages, searchHelpPages } from "../../packages/bots/src/server/assistantTools.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { gettingToKnowTools } from "../../packages/bots/src/server/gettingToKnow.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// Mercbot as the person's assistant in the app (amazing mode): help_search answers from the help pages with a link, and
// manage's set_preferences changes the person's own theme, accent, reply language and time zone at once and says what
// they had, and their country on the server, as them, with the line's Undo, and its set_home_tone is the home's owners' in every turn of their own (who may is the tone service's, called
// as the person: homeToneTurn.integration.test.js proves it in a real turn). No model and no database: each tool is
// called as the model would call it.

const PAGES = Object.freeze([
  { slug: "chats", title: "Rooms and people", text: "# Rooms and people\n\nA room holds people and bots. Recurring tasks are mentioned here once.\n" },
  { slug: "skills-and-routines", title: "Skills and recurring tasks", text: "# Skills and recurring tasks\n\n## Recurring tasks\n\nA recurring task runs on its schedule, by itself, and posts what it found.\n\n## Skills\n\nA skill is a saved way of working.\n" },
  { slug: "files", title: "Files", text: "# Files\n\nEvery room has its files.\n" }
]);

/** The assistant's tools for a turn, the lines they post kept in `posted`. */
function assistant({ device = { timeZone: "Europe/Rome", language: "English" }, tones = null, country = null } = {}) {
  const posted = [];
  const tools = buildAssistantTools({ post: async (messages) => posted.push(...messages), userId: "12", rooms: {}, helpPages: async () => PAGES, device, tones, country });
  return { tools, posted };
}

/** The person's country as the turn reads it and they change it, each save kept in `saved`; `refuse` fails the save. */
function personCountry(now = "AU", { refuse = null } = {}) {
  const saved = [];
  return {
    saved,
    read: async () => now,
    save: async (code) => {
      if (refuse) throw refuse;
      saved.push(code);
      return { country: code };
    }
  };
}

/**
 * The home's tone as the asking person changes it, each change kept in `changed`: an owner's, or anyone else's, which
 * the tone service refuses (homeTones.js, 403).
 */
function homeTones(tone = "neutral", { owner = true } = {}) {
  const changed = [];
  async function changeHomeTone(next) {
    if (!owner) throw Object.assign(new Error("Only the home's owners can change its tone."), { statusCode: 403 });
    changed.push(next);
  }
  return { changed, homeTone: async () => tone, changeHomeTone };
}

test("a question finds the page that answers it best first, with its title, an excerpt from its answer and its link", () => {
  const [best, next, ...rest] = searchHelpPages("How do recurring tasks work?", PAGES);
  assert.deepEqual(best, {
    title: "Skills and recurring tasks",
    excerpt: "A recurring task runs on its schedule, by itself, and posts what it found.",
    link: "/help/skills-and-routines"
  });
  assert.equal(next.link, "/help/chats");
  assert.deepEqual(rest, []);
});

test("a question of only quiet words, or that no page answers, finds nothing", () => {
  assert.deepEqual(searchHelpPages("how do I?", PAGES), []);
  assert.deepEqual(searchHelpPages("submarine", PAGES), []);
});

test("help_search answers with the matches, and says so when no page answers", async () => {
  const { tools } = assistant();
  const found = await tools.helpSearch.execute({ question: "files" });
  assert.deepEqual(found.matches.map((match) => match.link), ["/help/files"]);
  const none = await tools.helpSearch.execute({ question: "submarine" });
  assert.deepEqual(none.matches, []);
  assert.equal(none.status, "No help page answers that. Say so, and answer from what you know, or point them to the help centre at /help.");
});

test("Mercbot's own help pages are read in the help centre's order and answer a real question", async () => {
  const pages = await readHelpPages();
  assert.equal(pages[0].slug, "welcome");
  assert.deepEqual(searchHelpPages("recurring tasks", pages).slice(0, 1).map((match) => [match.link, match.title]), [["/help/skills-and-routines", "Skills, routines and watches"]]);
});

test("set_preferences changes the person's own preferences at once, says so in a line for them alone and returns what the device had", async () => {
  const { tools, posted } = assistant();
  const result = await tools.manage.execute({ action: "set_preferences", theme: "dark", language: "Italian", timeZone: "Australia/Perth" });
  assert.deepEqual(result.changed, { theme: "dark", language: "it", timeZone: "Australia/Perth" });
  assert.deepEqual(result.previous, { language: "English", timeZone: "Europe/Rome" });
  const text = "Changed the theme to dark, the bots' reply language to Italian and the time zone to Australia/Perth.";
  assert.deepEqual(posted, [{ kind: "event", role: "bot", body: { text, detail: text, preferences: { theme: "dark", language: "it", timeZone: "Australia/Perth" }, forUserId: "12" } }]);
});

test("set_preferences refuses in words what Settings doesn't offer, and changes nothing", async () => {
  const { tools, posted } = assistant();
  const set = (input) => tools.manage.execute({ action: "set_preferences", ...input });
  assert.deepEqual(await set({ theme: "purple" }), { error: "A theme is system, light or dark." });
  assert.deepEqual(await set({ accent: "pink" }), { error: "An accent is bot (the open bot's colour) or black." });
  assert.deepEqual(await set({ timeZone: "Perth" }), { error: "\"Perth\" isn't a time zone: give its region/city name, such as Australia/Perth, or auto." });
  assert.deepEqual(await set({ language: "Klingon" }), {
    error: "Settings offers these reply languages: Arabic, Chinese (China), Chinese (Taiwan), Czech, Danish, Dutch, English, Finnish, French, " +
      "German, Greek, Hebrew, Hindi, Hungarian, Indonesian, Italian, Japanese, Korean, Malay, Norwegian Bokmål, Polish, Brazilian Portuguese, " +
      "European Portuguese, Romanian, Russian, Spanish, Swedish, Thai, Turkish, Ukrainian, Vietnamese, or system."
  });
  assert.deepEqual(await set({}), { error: "Say which preference to change: theme, accent, language, timeZone or country." });
  assert.deepEqual(posted, []);
});

test("set_preferences changes the person's country on the server, as them, says it in their line and returns what they had", async () => {
  const country = personCountry("AU");
  const { tools, posted } = assistant({ country });
  const result = await tools.manage.execute({ action: "set_preferences", country: "Italy" });
  assert.deepEqual([country.saved, result.changed, result.previous], [["IT"], { country: "IT" }, { country: "AU" }]);
  const text = "Changed your country to Italy.";
  assert.deepEqual(posted, [{ kind: "event", role: "bot", body: { text, detail: text, preferences: { country: "IT" }, forUserId: "12" } }]);
  assert.match(result.status, /To put it back, call manage with set_preferences and what they had\.$/u);
});

test("set_preferences takes a country by its code too, beside the device's preferences", async () => {
  const country = personCountry("AU");
  const { tools } = assistant({ country });
  const result = await tools.manage.execute({ action: "set_preferences", country: "nz", theme: "dark" });
  assert.deepEqual([country.saved, result.changed, result.previous], [["NZ"], { theme: "dark", country: "NZ" }, { country: "AU" }]);
});

test("set_preferences refuses what isn't a country, and a country it can't change here, saving and saying nothing", async () => {
  const country = personCountry("AU");
  const { tools, posted } = assistant({ country });
  assert.deepEqual(await tools.manage.execute({ action: "set_preferences", country: "Atlantis" }), {
    error: "\"Atlantis\" isn't a country: give its name in English or its two-letter code, such as Italy or IT."
  });
  const nowhere = assistant();
  assert.deepEqual(await nowhere.tools.manage.execute({ action: "set_preferences", country: "IT" }), { error: "Your country can't be changed from here." });
  assert.deepEqual([country.saved, posted, nowhere.posted], [[], [], []]);
});

test("set_preferences says nothing changed when the server refuses the country, in its words", async () => {
  const country = personCountry("AU", { refuse: Object.assign(new Error("Choose one of the world's countries."), { statusCode: 400 }) });
  const { tools, posted } = assistant({ country });
  assert.deepEqual(await tools.manage.execute({ action: "set_preferences", country: "IT", theme: "dark" }), {
    error: "Choose one of the world's countries. Nothing was changed."
  });
  assert.deepEqual(posted, []);
});

test("set_home_tone changes the home's tone for an owner, saying what it was", async () => {
  const tones = homeTones("neutral");
  const { tools } = assistant({ tones });
  const result = await tools.manage.execute({ action: "set_home_tone", tone: "playful" });
  assert.deepEqual(tones.changed, ["playful"]);
  assert.deepEqual(result, {
    status: "The home's tone is Slightly playful now (it was Neutral). To put it back, call manage with set_home_tone and neutral.",
    previous: "neutral"
  });
});

test("set_home_tone refuses anyone but the home's owners in words, and changes nothing", async () => {
  const tones = homeTones("neutral", { owner: false });
  const { tools } = assistant({ tones });
  assert.deepEqual(await tools.manage.execute({ action: "set_home_tone", tone: "serious" }), {
    error: "Only the home's owners can change its tone, in Settings → General. Say so: it wasn't changed."
  });
  assert.deepEqual(tones.changed, []);
});

const SEAT = Object.freeze({ id: "13", workspace_id: "11", name: "Inkwell", made_by: "12", additions: "", user_id: "12", chat_id: "14", chat_bot_id: "140", chat: { id: "14", kind: "private" } });

test("each manage action is checked on its own: one missing its own field is refused before it runs", () => {
  const { tools } = assistant();
  const check = (input) => {
    const checked = tools.manage.inputSchema.safeParse(input);
    return checked.success ? "ok" : checked.error.issues.map((issue) => issue.message);
  };
  assert.equal(check({ action: "mute" }), "ok");
  assert.equal(check({ action: "set_preferences", theme: "dark" }), "ok");
  assert.deepEqual(check({ action: "rename_room" }), ["rename_room needs name: the room's new name."]);
  assert.deepEqual(check({ action: "take_bot_out" }), ["take_bot_out needs name: the bot's or person's name, as the room lists them."]);
  assert.deepEqual(check({ action: "rename_file", path: "/files/chat/a.txt" }), ["rename_file needs name: its new name alone."]);
  assert.deepEqual(check({ action: "set_home_tone" }), ["set_home_tone needs tone: how the home's bots should sound."]);
  assert.notEqual(check({ action: "room_settings" }), "ok", "no such action");
});

test("in the welcome chat, whose own set_home_tone sets the tone, manage offers no set_home_tone", async () => {
  const tones = homeTones();
  const tools = buildAssistantTools({ post: async () => {}, userId: "12", rooms: {}, tones, homeTone: false });
  assert.equal(tools.manage.inputSchema.safeParse({ action: "set_home_tone", tone: "serious" }).success, false);
  assert.deepEqual(await tools.manage.execute({ action: "set_home_tone", tone: "serious" }), { error: "manage has no action set_home_tone." });
  assert.deepEqual(tones.changed, []);
  const ids = buildTools(turnDoubles({
    seat: SEAT,
    leadsChat: true,
    gettingToKnowTools: gettingToKnowTools({ rename: async () => ({}), changeTone: async () => ({}), done: async () => ({}) })
  })).tools;
  assert.deepEqual(Object.values(ids).filter((tool) => tool.id === "set_home_tone").length, 1, "set_home_tone is offered once");
  assert.equal(ids.manage.inputSchema.safeParse({ action: "set_home_tone", tone: "serious" }).success, false);
});

test("the person's own turn offers help_search and manage; work another bot asked for offers them and refuses manage", async () => {
  const ids = (tools) => Object.values(tools).map((tool) => tool.id);
  const own = buildTools(turnDoubles({ seat: SEAT, leadsChat: true })).tools;
  for (const id of ["help_search", "manage"]) assert.ok(ids(own).includes(id), `${id} is offered`);
  const asked = buildTools(turnDoubles({ seat: SEAT, leadsChat: true, viaBot: true })).tools;
  assert.deepEqual(await asked.manage.execute({ action: "set_preferences", theme: "dark" }), {
    error: "manage isn't available in work another bot asked for: only the person's own turn can use it. Do the job without it, or say what's needed."
  });
  const routine = buildTools(turnDoubles({ seat: SEAT, leadsChat: true, routineRun: true, routine: { id: "1", runId: "1" } })).tools;
  assert.deepEqual(ids(routine).filter((id) => ["help_search", "manage"].includes(id)), [], "a routine's run doesn't offer them");
});
