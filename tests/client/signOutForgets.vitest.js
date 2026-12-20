import { effectScope } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stubGlobalForFile } from "./fileGlobals.js";

// Signing out forgets the person on this device (D-284): the chats' unsent drafts and a message waiting to be sent, the
// home used last, the values an app's form remembers for its next record and what another app shared that no chat took,
// none of them kept by person, go before the session ends, and a shell still open saves no draft back; what isn't the
// person's (the theme, the reminders' choice, the shell's layout) stays. The account JSKIT's sign-in screen remembers
// (its address and name, "Welcome back") goes too, unless the person chose Remember me on this device, which the screen
// records in it (`chosen: true`).
// JSKIT's sign-out runs every step a package added (auth-web's addSignOutStep): the stand-in keeps them as JSKIT does and
// runs them as its sign-out does. The browser's storage is a stand-in; the clock is the test's.
const signOutSteps = vi.hoisted(() => new Set());
vi.mock("@jskit-ai/auth-web/client/runtime/useSignOut", () => ({
  addSignOutStep: (step) => {
    signOutSteps.add(step);
    return () => signOutSteps.delete(step);
  }
}));
const stored = new Map();
let refused = false;
const storage = {
  get length() {
    return stored.size;
  },
  key: (index) => [...stored.keys()][index] ?? null,
  getItem: (key) => stored.get(key) ?? null,
  setItem: (key, value) => {
    if (refused) throw new Error("The storage is refused.");
    stored.set(key, String(value));
  },
  removeItem: (key) => {
    if (refused) throw new Error("The storage is refused.");
    stored.delete(key);
  }
};
stubGlobalForFile("window", { localStorage: storage, addEventListener: () => {}, removeEventListener: () => {} });
stubGlobalForFile("localStorage", storage);
// The browser's caches: the service worker keeps what another app shared under "mercbot-shared" (sharedIn.js).
const caches = new Set();
stubGlobalForFile("caches", { delete: async (name) => caches.delete(name) });
const { configureSignOutForgets } = await import("../../src/components/mercbot/signOutForgets.js");
const { useDrafts } = await import("../../src/components/mercbot/useDrafts.js");
const { lastHome, rememberHome } = await import("../../src/components/mercbot/homeApi.js");

/** JSKIT's sign-out, as far as the steps go: each one, in turn, before the session ends. */
async function signOut() {
  for (const step of [...signOutSteps]) await step();
}

afterEach(() => {
  stored.clear();
  caches.clear();
  refused = false;
  vi.useRealTimers();
});

describe("signing out on this device", () => {
  it("forgets the drafts, a message waiting to be sent, the home used last and an app form's remembered values, and nothing else", async () => {
    configureSignOutForgets();
    stored.set("mercbot.chatDrafts", JSON.stringify({ 7: "Pick up milk" }));
    stored.set("mercbot.chatSend", JSON.stringify({ chatId: "31", text: "Compare this app with its template.", at: 1 }));
    rememberHome("rossi");
    stored.set("mercbot.app.rossi.expenses.payer", JSON.stringify({ value: "Anna" }));
    for (const kept of ["mercbot.shell", "mercbot.notify.noReminders", "jskit.themePreference", "mercbot.appNotice.party"]) stored.set(kept, "1");
    await signOut();
    expect([...stored.keys()].sort()).toEqual(["jskit.themePreference", "mercbot.appNotice.party", "mercbot.notify.noReminders", "mercbot.shell"]);
    expect(lastHome()).toBe("");
  });

  it("forgets the account the sign-in screen remembers, where Remember me on this device was never chosen (its default)", async () => {
    configureSignOutForgets();
    stored.set("auth.rememberedAccount", JSON.stringify({ email: "anna@example.com", displayName: "Anna" }));
    await signOut();
    expect([...stored.keys()]).toEqual([]);
  });

  it("keeps the remembered account where the person chose Remember me on this device", async () => {
    configureSignOutForgets();
    const anna = JSON.stringify({ email: "anna@example.com", displayName: "Anna", chosen: true });
    stored.set("auth.rememberedAccount", anna);
    await signOut();
    expect([...stored.entries()]).toEqual([["auth.rememberedAccount", anna]]);
  });

  it("forgets what another app shared that no chat took yet, and the browser's other caches stay", async () => {
    configureSignOutForgets();
    for (const name of ["mercbot-shared", "workbox-precache"]) caches.add(name);
    await signOut();
    expect([...caches]).toEqual(["workbox-precache"]);
  });

  it("leaves no draft an open shell was about to save", async () => {
    vi.useFakeTimers();
    configureSignOutForgets();
    const scope = effectScope();
    const { currentDraft } = scope.run(() => useDrafts({ currentChatId: () => "7" }));
    currentDraft.value = "The PIN is 4512";
    await signOut();
    expect(currentDraft.value).toBe("");
    await vi.advanceTimersByTimeAsync(400);
    scope.stop();
    expect(stored.has("mercbot.chatDrafts")).toBe(false);
  });

  it("signs out even where the browser refuses its storage", async () => {
    configureSignOutForgets();
    stored.set("mercbot.chatDrafts", "{}");
    refused = true;
    await expect(signOut()).resolves.toBeUndefined();
  });

  it("runs its step once, however often it is set up", async () => {
    configureSignOutForgets();
    configureSignOutForgets();
    expect(signOutSteps.size).toBe(1);
  });
});
