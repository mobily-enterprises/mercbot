import { describe, expect, it } from "vitest";
import { applyPreferences, askerOf, createPreferenceLines } from "../../src/components/mercbot/preferencesFromLine.js";
import { undoBotChange } from "../../src/components/mercbot/botUndo.js";

// A preference change Mercbot made when the person asked (the server's my_preferences): a line whose `body.preferences`
// carries the new values, applied on the asking person's page as Settings → General would, once, with an Undo that puts
// back what the page had (preferencesFromLine.js).

/** Settings' four places, kept in a plain object: each `set` noted, as setTheme and shellPreferences would take it. */
function settings(start = { theme: "system", accent: "bot", language: "system", timeZone: "auto" }) {
  const values = { ...start };
  const sets = [];
  const targets = Object.fromEntries(Object.keys(values).map((key) => [key, {
    get: () => values[key],
    set: (value) => { values[key] = value; sets.push(`${key}=${value}`); }
  }]));
  return { values, sets, targets };
}
const asked = (id, userId, at) => ({ id, kind: "text", role: "user", authorUserId: userId, createdAt: at, body: { text: "Dark, please" } });
const changed = (id, preferences, at) => ({ id, kind: "event", role: "bot", authorBotId: "5", createdAt: at, body: { text: "Changed it.", preferences } });
const OLDER = [asked("1", "7", "2026-12-21T09:00:00.000Z"), changed("2", { theme: "light" }, "2026-12-21T09:00:01.000Z")];

describe("applying a preference change", () => {
  it("sets each value the line names through Settings' own setter and answers what each was", () => {
    const { values, sets, targets } = settings();
    expect(applyPreferences({ theme: "dark", language: "it" }, targets)).toEqual({ theme: "system", language: "system" });
    expect(sets).toEqual(["theme=dark", "language=it"]);
    expect(values).toEqual({ theme: "dark", accent: "bot", language: "it", timeZone: "auto" });
  });

  it("leaves alone what it doesn't know", () => {
    const { sets, targets } = settings();
    expect(applyPreferences({ volume: 11 }, targets)).toEqual({});
    expect(sets).toEqual([]);
  });
});

describe("who asked for a line", () => {
  it("is the person whose message came last before it", () => {
    const lines = [asked("1", "7", "a"), asked("2", "9", "b"), changed("3", { theme: "dark" }, "c")];
    expect(askerOf(lines, 2)).toBe("9");
  });

  it("is the person the line names, when it names one", () => {
    const line = { ...changed("3", { theme: "dark" }, "c"), body: { text: "", preferences: {}, forUserId: 7 } };
    expect(askerOf([asked("1", "9", "a"), line], 1)).toBe("7");
  });
});

describe("following a chat's preference lines", () => {
  it("applies a line that arrives after the chat was first seen, once, on the asking person's page", () => {
    const { values, sets, targets } = settings();
    const lines = createPreferenceLines({ me: () => "7", targets });
    lines.follow("1", OLDER);
    expect(sets, "a change already in the chat as it opens").toEqual([]);
    const now = [...OLDER, asked("3", "7", "2026-12-21T10:00:00.000Z"), changed("4", { theme: "dark", timeZone: "Australia/Perth" }, "2026-12-21T10:00:01.000Z")];
    lines.follow("1", now);
    lines.follow("1", [...now]);
    expect(sets).toEqual(["theme=dark", "timeZone=Australia/Perth"]);
    expect(values.theme).toBe("dark");
    expect([lines.applied("4"), lines.applied("2")]).toEqual([true, false]);
  });

  it("never applies a line someone else asked for", () => {
    const { sets, targets } = settings();
    const lines = createPreferenceLines({ me: () => "7", targets });
    lines.follow("1", OLDER);
    lines.follow("1", [...OLDER, asked("3", "9", "2026-12-21T10:00:00.000Z"), changed("4", { theme: "dark" }, "2026-12-21T10:00:01.000Z")]);
    expect(sets).toEqual([]);
    expect(lines.applied("4")).toBe(false);
  });

  it("never applies an older page of the chat read later", () => {
    const { sets, targets } = settings();
    const lines = createPreferenceLines({ me: () => "7", targets });
    lines.follow("1", [asked("5", "7", "2026-12-21T11:00:00.000Z")]);
    lines.follow("1", [...OLDER, asked("5", "7", "2026-12-21T11:00:00.000Z")]);
    expect(sets).toEqual([]);
  });

  it("waits for a chat's messages before taking what's already there as seen", () => {
    const { sets, targets } = settings();
    const lines = createPreferenceLines({ me: () => "7", targets });
    lines.follow("1", []);
    lines.follow("1", OLDER);
    expect(sets).toEqual([]);
  });

  it("puts back what the page had with Undo, once", () => {
    const { values, sets, targets } = settings({ theme: "light", accent: "black", language: "fr", timeZone: "Europe/Rome" });
    const lines = createPreferenceLines({ me: () => "7", targets });
    lines.follow("1", OLDER);
    lines.follow("1", [...OLDER, asked("3", "7", "2026-12-21T10:00:00.000Z"), changed("4", { accent: "bot", language: "it" }, "2026-12-21T10:00:01.000Z")]);
    expect(lines.undone("4")).toBe(false);
    lines.undo("4");
    lines.undo("4");
    expect(sets).toEqual(["accent=bot", "language=it", "accent=black", "language=fr"]);
    expect(values).toEqual({ theme: "light", accent: "black", language: "fr", timeZone: "Europe/Rome" });
    expect(lines.undone("4")).toBe(true);
  });

  it("puts back with Undo only what is still as the line set it, never a later change", () => {
    const { values, targets } = settings();
    const lines = createPreferenceLines({ me: () => "7", targets });
    lines.follow("1", OLDER);
    const first = [...OLDER, asked("3", "7", "2026-12-21T10:00:00.000Z"), changed("4", { theme: "dark", language: "it" }, "2026-12-21T10:00:01.000Z")];
    lines.follow("1", first);
    lines.follow("1", [...first, asked("5", "7", "2026-12-21T10:05:00.000Z"), changed("6", { theme: "light" }, "2026-12-21T10:05:01.000Z")]);
    lines.undo("4");
    expect([values.theme, values.language, lines.undone("4")]).toEqual(["light", "system", true]);
  });

  it("is put back by the line's Undo chip, as the timeline gives it", async () => {
    const { values, targets } = settings();
    const lines = createPreferenceLines({ me: () => "7", targets });
    lines.follow("1", OLDER);
    lines.follow("1", [...OLDER, asked("3", "7", "2026-12-21T10:00:00.000Z"), changed("4", { theme: "dark" }, "2026-12-21T10:00:01.000Z")]);
    expect(await undoBotChange({ op: "preferences", lineId: "4" }, { preferences: lines })).toBe(null);
    expect([values.theme, lines.undone("4")]).toEqual(["system", true]);
  });
});
