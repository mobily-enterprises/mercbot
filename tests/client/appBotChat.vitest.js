import { describe, expect, it } from "vitest";
import { chipsFor, offersChat, seesLine } from "../../src/components/apps/appBotChat.js";
import { suggestionsFor } from "../../packages/apps/src/shared/botBrief.js";

// An app's chat with its bot (D-147), at the cheapest level: when the frame offers it, and the questions it suggests.

const COACH = { id: "7", name: "Coach", color: "#0B8043", shape: "tuft" };
const live = { app: { kind: "app" }, definition: { home: "lesson", screens: { lesson: {} } }, bot: COACH };

describe("an app's chat with its bot", () => {
  it("is offered on a live app with a bot", () => {
    expect(offersChat(live, "live")).toBe(true);
  });

  it.each([
    ["a draft's preview", live, "draft"],
    ["a view", { ...live, app: { kind: "view" } }, "live"],
    ["an app not published", { ...live, definition: null }, "live"],
    ["a home with no bot", { ...live, bot: null }, "live"],
    ["nothing open", null, "live"]
  ])("is never offered on %s", (_what, frame, mode) => {
    expect(offersChat(frame, mode)).toBe(false);
  });

  const definition = { suggestions: { lesson: ["What's wrong with my code?", "Give me a hint"] } };

  it("suggests the screen's own questions", () => {
    expect(suggestionsFor(definition, "lesson")).toEqual(["What's wrong with my code?", "Give me a hint"]);
  });

  it("suggests two questions for any screen without its own", () => {
    expect(suggestionsFor(definition, "course")).toEqual(["What can I do here?", "How does this app work?"]);
  });

  it("shows the suggestions while the message box is empty, or only spaces", () => {
    expect([chipsFor("", suggestionsFor(definition, "lesson")), chipsFor("  ", ["A?"])]).toEqual([["What's wrong with my code?", "Give me a hint"], ["A?"]]);
  });

  it("shows no suggestions once something is typed", () => {
    expect(chipsFor("Why does test 2 fail?", ["A?"])).toEqual([]);
  });

  describe("says in a line what the bot sees with the next message", () => {
    const code = Array.from({ length: 12 }, (_, at) => `line ${at}`).join("\n");
    const snapshot = {
      screen: { key: "lesson", title: "Lesson" },
      record: { table: "Lessons", id: "12", title: "Doubles", values: [] },
      forms: [{ about: "editing My progress #40", fields: [{ label: "Your answer", key: "code", value: code, unsaved: true }, { label: "Notes", key: "notes", value: "Ask Ada" }, { label: "Empty", key: "e", value: "" }] }],
      shown: [], lists: [], params: {}
    };

    it("the screen, the record open and the typed fields by size, never their text", () => {
      expect(seesLine(snapshot)).toBe("Sees: Lesson · Doubles · Your answer (12 lines) · Notes (7 characters)");
    });

    it("a record without a title by its table and number", () => {
      expect(seesLine({ ...snapshot, record: { table: "Lessons", id: "12", title: "", values: [] }, forms: [] })).toBe("Sees: Lesson · Lessons #12");
    });

    it("three fields, and how many more", () => {
      const many = { ...snapshot, record: null, forms: [{ about: "", fields: ["A", "B", "C", "D", "E"].map((label) => ({ label, key: label, value: "x" })) }] };
      expect(seesLine(many)).toBe("Sees: Lesson · A (1 character) · B (1 character) · C (1 character) and 2 more");
    });

    it("nothing when nothing is open", () => {
      expect(seesLine(null)).toBe("");
    });
  });
});
