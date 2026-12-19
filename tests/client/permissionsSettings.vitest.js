import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// Settings → Permissions: the auto-review switch and the person's own rules, what always needs their yes and what bots
// may do without asking. A rule deleted goes at once and is said with Undo, which adds it back. The policy routes are
// stand-ins noting each change: the read fails while the test says so, and a new rule is refused while the test says so.
const server = vi.hoisted(() => ({ readFails: false, refuseRule: false, reads: 0, calls: [] }));
const POLICY = { autoReview: true, rules: [{ id: "1", behaviour: "ask", action: "send an email to someone new" }] };
const REFUSAL = Object.assign(new Error("That rule is already in your list."), { status: 409 });
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    policy: async () => {
      server.reads += 1;
      if (server.readFails) throw Object.assign(new Error("Request failed with status 503."), { status: 503 });
      return POLICY;
    },
    addRule: async (rule) => {
      server.calls.push(["addRule", rule]);
      if (server.refuseRule) throw REFUSAL;
      return { ...POLICY, rules: [...POLICY.rules, { id: "2", ...rule }] };
    },
    deleteRule: async (ruleId) => {
      server.calls.push(["deleteRule", ruleId]);
      return { ...POLICY, rules: POLICY.rules.filter((rule) => rule.id !== ruleId) };
    }
  }
}));
const { default: MercbotSettingsPermissions } = await import("../../src/components/mercbot/MercbotSettingsPermissions.vue");
/** The skeleton's bones, in order, each named by its type (Vuetify's v-skeleton-loader__<type>). */
const bones = (html) => [...html.matchAll(/v-skeleton-loader__bone v-skeleton-loader__([\w-]+)/gu)].map(([, type]) => type);

/** The section's words once its first read has answered, as a browser shows it a moment after it opens. */
const loadedWords = async () => (await rendered(MercbotSettingsPermissions, {}, (setup) => setup.load())).text;

describe("Settings → Permissions", () => {
  it("adds a rule and closes the new rule's field", async () => {
    const page = bareMount(MercbotSettingsPermissions);
    await nextTurn();
    await page.setup.startAdding("allow");
    page.setup.draft = "add events to my calendar";
    await page.setup.add();
    expect(page.setup.adding).toBe("");
    expect(page.setup.policy.rules.map((rule) => [rule.behaviour, rule.action])).toEqual([
      ["ask", "send an email to someone new"],
      ["allow", "add events to my calendar"]
    ]);
    page.unmount();
  });

  it("keeps a refused rule's words in its open field, and says why", async () => {
    server.refuseRule = true;
    try {
      const failures = [];
      const page = bareMount(MercbotSettingsPermissions, { onFailure: (error) => failures.push(error) });
      await nextTurn();
      await page.setup.startAdding("ask");
      page.setup.draft = "send an email to someone new";
      await page.setup.add();
      expect([page.setup.adding, page.setup.draft]).toEqual(["ask", "send an email to someone new"]);
      expect(failures).toEqual([REFUSAL]);
      page.unmount();
    } finally {
      server.refuseRule = false;
    }
  });

  it("deletes a rule at once, names it in the snackbar, and Undo adds it back to its list", async () => {
    server.calls.length = 0;
    const notes = [];
    const page = bareMount(MercbotSettingsPermissions, { onNotify: (message, action) => notes.push({ message, action }) });
    await nextTurn();
    await page.setup.remove(POLICY.rules[0]);
    expect(page.setup.policy.rules).toEqual([]);
    expect(notes.map((note) => [note.message, note.action?.label])).toEqual([["Deleted the rule “send an email to someone new” from Always ask.", "Undo"]]);
    await notes[0].action.handler();
    expect(server.calls).toEqual([["deleteRule", "1"], ["addRule", { action: "send an email to someone new", behaviour: "ask" }]]);
    expect(page.setup.policy.rules.at(-1)).toEqual({ id: "2", behaviour: "ask", action: "send an email to someone new" });
    page.unmount();
  });

  it("says in place when the rules didn't load, with Try again", async () => {
    server.readFails = true;
    try {
      expect(await loadedWords()).toBe("Your permission rules didn't load. Something went wrong on Mercbot's side. Try again. Try again");
    } finally {
      server.readFails = false;
    }
  });

  it("Try again reads the rules again and shows them", async () => {
    server.readFails = true;
    const page = bareMount(MercbotSettingsPermissions);
    await nextTurn();
    expect([page.setup.policy, page.setup.loadFailed]).toEqual([null, "Your permission rules didn't load. Something went wrong on Mercbot's side. Try again."]);
    server.readFails = false;
    const before = server.reads;
    await page.setup.load();
    expect(server.reads).toBe(before + 1);
    expect([page.setup.policy, page.setup.loadFailed]).toEqual([POLICY, ""]);
    page.unmount();
  });
});

describe("Settings → Permissions while its rules load", () => {
  it("holds the shape of its cards, saying nothing yet", async () => {
    const { html, text } = await rendered(MercbotSettingsPermissions);
    expect(html).toContain('aria-busy="true"');
    expect(bones(html)).toEqual(["list-item-two-line", "sentences", "text", "text"]);
    expect(text).toBe("");
  });
});
