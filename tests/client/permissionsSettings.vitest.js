import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";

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

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The section's HTML once its first read has answered, as a browser shows it a moment after it opens. */
async function rendered() {
  const app = createSSRApp({ render: () => h(MercbotSettingsPermissions) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type === MercbotSettingsPermissions) await this.$.setupState.load();
    }
  });
  return (await renderToString(app)).replaceAll("&#39;", "'").replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
}

describe("Settings → Permissions", () => {
  it("adds a rule and closes the new rule's field", async () => {
    const page = bareMount(MercbotSettingsPermissions);
    await settle();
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
      await settle();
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
    await settle();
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
      expect(await rendered()).toBe("Your permission rules didn't load. Try again");
    } finally {
      server.readFails = false;
    }
  });

  it("Try again reads the rules again and shows them", async () => {
    server.readFails = true;
    const page = bareMount(MercbotSettingsPermissions);
    await settle();
    expect([page.setup.policy, page.setup.loadFailed]).toEqual([null, true]);
    server.readFails = false;
    const before = server.reads;
    await page.setup.load();
    expect(server.reads).toBe(before + 1);
    expect([page.setup.policy, page.setup.loadFailed]).toEqual([POLICY, false]);
    page.unmount();
  });
});

describe("Settings → Permissions while its rules load", () => {
  it("holds the shape of its cards, saying nothing yet", async () => {
    const app = createSSRApp({ render: () => h(MercbotSettingsPermissions) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("v-skeleton-loader");
    expect(html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim()).toBe("");
  });
});
