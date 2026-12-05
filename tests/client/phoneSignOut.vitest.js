import { afterEach, describe, expect, it, vi } from "vitest";

// Signing out of the phone app leaves nothing of the person on the phone's home screen or Lock Screen: their home and
// chats go from the widget (phoneWidget.js), their home from the app's shortcuts (phoneShortcuts.js), and a bot's work
// in one of their chats from the Live Activities (phoneActivities.js), so the next person on the phone sees none of it.
// JSKIT's sign-out runs every step a package added (auth-web's addSignOutStep) before the session ends: the stand-in
// keeps them as JSKIT does and runs them as its sign-out does. Each phone capability is a stand-in keeping what it shows.
const signOutSteps = vi.hoisted(() => new Set());
vi.mock("@jskit-ai/auth-web/client/runtime/useSignOut", () => ({
  addSignOutStep: (step) => {
    signOutSteps.add(step);
    return () => signOutSteps.delete(step);
  }
}));
const { WIDGET_SUMMARY_KEY, configurePhoneWidget, showWidgetSummary } = await import("../../src/components/mercbot/phoneWidget.js");
const { configurePhoneShortcuts, showHomeShortcuts } = await import("../../src/components/mercbot/phoneShortcuts.js");
const { LONG_WORK_MS, configurePhoneActivities, followChatWork } = await import("../../src/components/mercbot/phoneActivities.js");

/** JSKIT's sign-out, as far as the steps go: each one, in turn, before the session ends. */
async function signOut() {
  for (const step of [...signOutSteps]) await step();
}

const home = { slug: "rossi", homeName: "The Rossis", chats: [{ id: "1", title: "Plans", unread: true }] };

afterEach(() => {
  configurePhoneWidget(null);
  configurePhoneShortcuts(null);
  configurePhoneActivities(null);
});

describe("signing out of the phone app", () => {
  it("takes the home and its chats off the widget", async () => {
    const kept = new Map();
    configurePhoneWidget({ available: true, set: async (key, value) => kept.set(key, value), remove: async (key) => kept.delete(key) });
    await showWidgetSummary(home);
    expect([...kept.keys()]).toEqual([WIDGET_SUMMARY_KEY]);
    await signOut();
    expect([...kept.keys()]).toEqual([]);
    // The next person's home is written again, though it reads as the last one did.
    await showWidgetSummary(home);
    expect([...kept.keys()]).toEqual([WIDGET_SUMMARY_KEY]);
  });

  it("takes the home's shortcuts away", async () => {
    const shown = [];
    configurePhoneShortcuts({ available: true, set: async (list) => shown.push(list.map((shortcut) => shortcut.path)) });
    await showHomeShortcuts("rossi");
    await signOut();
    expect(shown).toEqual([["/w/rossi", "/w/rossi/files", "/w/rossi/apps"], []]);
  });

  it("ends a bot's work on the Lock Screen, its last words naming no chat", async () => {
    const running = new Map();
    const asked = [];
    configurePhoneActivities({
      available: true,
      supported: async () => true,
      list: async () => [...running].map(([id, data]) => ({ id, state: "active", startedAt: 1, data, pushToken: "" })),
      start: async ({ data }) => { running.set("act-1", data); asked.push(["start", data]); return "act-1"; },
      update: async (id, data) => { running.set(id, data); asked.push(["update", id, data]); },
      end: async (id, data, options) => { running.delete(id); asked.push(["end", id, data, ...(options ? [options] : [])]); }
    });
    await followChatWork({ work: { 7: "Booking the train" }, titleOf: () => "Trip plans", now: 0 });
    await followChatWork({ work: { 7: "Booking the train" }, titleOf: () => "Trip plans", now: LONG_WORK_MS });
    await signOut();
    expect(asked).toEqual([
      ["start", { title: "Trip plans", step: "Booking the train" }],
      ["end", "act-1", { title: "Mercbot", step: "Signed out" }, { dismissal: "immediate" }]
    ]);
    expect([...running.keys()]).toEqual([]);
  });

  it("asks nothing more of sign-out on the web", () => {
    configurePhoneWidget({ available: false });
    configurePhoneShortcuts({ available: false });
    configurePhoneActivities({ available: false });
    expect(signOutSteps.size).toBe(0);
  });
});
