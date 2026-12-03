import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Account settings → Bots: the Auto-review switch and the person's own rules. Each change saves at once and shows the
// policy the server answers with; one refused says so and keeps what was typed. Settings that couldn't load say so, and
// Try again reads them again. The policy routes are stand-ins.
const server = vi.hoisted(() => ({ refuse: false, refusal: null, hold: null, policyFails: 0, policyReads: 0, policy: { autoReview: true, rules: [] }, calls: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => {
  const answer = (call, change) => async (...args) => {
    server.calls.push([call, ...args]);
    if (server.hold) await server.hold;
    if (server.refusal) throw server.refusal;
    if (server.refuse) throw new Error("Request failed with status 500.");
    server.policy = change(...args);
    return server.policy;
  };
  return {
    botsApi: {
      policy: async () => {
        server.policyReads += 1;
        if (server.policyFails > 0) {
          server.policyFails -= 1;
          throw new Error("Request failed with status 503.");
        }
        return server.policy;
      },
      setAutoReview: answer("autoReview", (autoReview) => ({ ...server.policy, autoReview })),
      addRule: answer("add", (rule) => ({ ...server.policy, rules: [...server.policy.rules, { id: String(server.policy.rules.length + 1), ...rule }] })),
      updateRule: answer("update", (id, rule) => ({ ...server.policy, rules: server.policy.rules.map((entry) => (entry.id === id ? { id, ...rule } : entry)) })),
      deleteRule: answer("delete", (id) => ({ ...server.policy, rules: server.policy.rules.filter((entry) => entry.id !== id) }))
    }
  };
});
const { default: AccountSettingsBotsSection } = await import("../../src/components/account/settings/AccountSettingsBotsSection.vue");
const { createSSRApp, h } = await import("vue");
const { renderToString } = await import("vue/server-renderer");
const { createVuetify } = await import("vuetify");
const { createMaterialVuetifyOptions } = await import("@jskit-ai/material-web/client");
const { theme } = await import("../../src/theme/index.js");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Account settings' Bots section", () => {
  it("adds a rule, empties the form, edits it and turns Auto-review off", async () => {
    Object.assign(server, { refuse: false, policyFails: 0, policy: { autoReview: true, rules: [] } });
    const section = bareMount(AccountSettingsBotsSection);
    await settle();
    section.setup.draft = { action: "set up a weekly reminder", behaviour: "ask" };
    await section.setup.addRule();
    expect(section.setup.policy.rules).toEqual([{ id: "1", action: "set up a weekly reminder", behaviour: "ask" }]);
    expect(section.setup.draft).toEqual({ action: "", behaviour: "allow" });

    section.setup.startEdit(section.setup.policy.rules[0]);
    section.setup.editDraft = { action: "set up a weekly reminder", behaviour: "allow" };
    await section.setup.saveEdit();
    expect(section.setup.policy.rules).toEqual([{ id: "1", action: "set up a weekly reminder", behaviour: "allow" }]);
    expect(section.setup.editingId).toBe("");

    section.setup.toggleAutoReview();
    await settle();
    expect([section.setup.policy.autoReview, section.setup.failed]).toEqual([false, false]);
    section.unmount();
  });

  it("says a refused rule didn't save, and keeps what was typed", async () => {
    Object.assign(server, { refuse: false, policyFails: 0, policy: { autoReview: true, rules: [] } });
    const section = bareMount(AccountSettingsBotsSection);
    await settle();
    server.refuse = true;
    section.setup.draft = { action: "send an email", behaviour: "ask" };
    await section.setup.addRule();
    expect(section.setup.failed).toBe(true);
    expect(section.setup.draft).toEqual({ action: "send an email", behaviour: "ask" });
    expect(section.setup.policy).toEqual({ autoReview: true, rules: [] });
    server.refuse = false;
    section.unmount();
  });

  it("says the settings couldn't load, and shows them after Try again", async () => {
    Object.assign(server, { refuse: false, policy: { autoReview: true, rules: [] } });
    server.policyFails = 1;
    server.policyReads = 0;
    const section = bareMount(AccountSettingsBotsSection);
    await settle();
    expect([section.setup.policy, section.setup.failed]).toEqual([null, true]);
    await section.setup.load();
    expect([server.policyReads, section.setup.policy, section.setup.failed]).toEqual([2, { autoReview: true, rules: [] }, false]);
    section.unmount();
  });

  it("shows the server's own words when it refuses a rule, and its own when the server fails out of sight", async () => {
    Object.assign(server, { refuse: false, policyFails: 0, policy: { autoReview: true, rules: [] } });
    const section = bareMount(AccountSettingsBotsSection);
    await settle();
    server.refusal = Object.assign(new Error("Describe the action first."), { status: 400, code: "bots_rule_action_missing" });
    section.setup.draft = { action: " x ", behaviour: "ask" };
    await section.setup.addRule();
    const refused = section.setup.problem;
    server.refusal = Object.assign(new Error("Internal server error."), { status: 500 });
    await section.setup.addRule();
    expect([refused, section.setup.problem]).toEqual(["Describe the action first.", "That didn't save. Try again."]);
    server.refusal = null;
    section.unmount();
  });

  it("deletes a rule once when Delete is pressed again while it's being deleted", async () => {
    Object.assign(server, { refuse: false, policyFails: 0, policy: { autoReview: true, rules: [{ id: "1", action: "send an email", behaviour: "ask" }] }, calls: [] });
    const section = bareMount(AccountSettingsBotsSection);
    await settle();
    let release = null;
    server.hold = new Promise((resolve) => (release = resolve));
    const first = section.setup.deleteRule({ id: "1" });
    const second = section.setup.deleteRule({ id: "1" });
    server.hold = null;
    release();
    await Promise.all([first, second]);
    expect(server.calls.filter(([call]) => call === "delete")).toEqual([["delete", "1"]]);
    section.unmount();
  });

  it("keeps Auto-review's switch in the keyboard's reach while its change saves: aria-disabled, never disabled", async () => {
    Object.assign(server, { refuse: false, refusal: null, policyFails: 0, policy: { autoReview: true, rules: [] } });
    const app = createSSRApp({ render: () => h(AccountSettingsBotsSection) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      serverPrefetch() {
        if (this.$.type !== AccountSettingsBotsSection) return;
        Object.assign(this.$.setupState, { policy: { autoReview: true, rules: [] }, saving: true });
      }
    });
    const html = await renderToString(app);
    const control = /<button[^>]*role="switch"[^>]*>/u.exec(html)?.[0] || "";
    expect([control.includes('aria-disabled="true"'), / disabled(=|\s|>)/u.test(control), control.includes('aria-label="Auto-review"')]).toEqual([true, false, true]);
  });
});
