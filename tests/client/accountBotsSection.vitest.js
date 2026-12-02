import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Account settings → Bots: the Auto-review switch and the person's own rules. Each change saves at once and shows the
// policy the server answers with; one refused says so and keeps what was typed. Settings that couldn't load say so, and
// Try again reads them again. The policy routes are stand-ins.
const server = vi.hoisted(() => ({ refuse: false, policyFails: 0, policyReads: 0, policy: { autoReview: true, rules: [] }, calls: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => {
  const answer = (call, change) => async (...args) => {
    server.calls.push([call, ...args]);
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
});
