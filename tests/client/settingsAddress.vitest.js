import { effectScope, nextTick, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { useShellDialogs } from "../../src/components/mercbot/useShellDialogs.js";

// Settings has an address: ?settings=<section> opens that section (a link in an email, back from another site, a
// reload), and stays in the address while Settings is open, so a reload or a shared link comes back to the same
// section; choosing another section names it in place, and closing Settings takes it out. The route and router are
// stand-ins recording each call.

function shellAt(query) {
  const route = reactive({ query });
  const go = (to) => {
    route.query = to.query;
  };
  const router = { push: vi.fn(go), replace: vi.fn(go) };
  const scope = effectScope();
  const dialogs = scope.run(() => useShellDialogs({ route, router }));
  return { dialogs, route, router, stop: () => scope.stop() };
}

describe("Settings' address", () => {
  it("opens the section a link names and keeps it in the address while Settings is open", async () => {
    const shell = shellAt({ chat: "4", settings: "vault" });
    await nextTick();
    expect([shell.dialogs.settingsOpen.value, shell.dialogs.settingsSection.value]).toEqual([true, "vault"]);
    expect(shell.route.query).toEqual({ chat: "4", settings: "vault" });
    shell.stop();
  });

  it("names the section in the address when Settings opens from the app, and the one chosen after, in place", async () => {
    const shell = shellAt({ chat: "4" });
    shell.dialogs.openSettings("files");
    await nextTick();
    expect(shell.route.query).toEqual({ chat: "4", settings: "files" });
    shell.dialogs.settingsSection.value = "usage";
    await nextTick();
    expect(shell.route.query).toEqual({ chat: "4", settings: "usage" });
    expect(shell.router.push).not.toHaveBeenCalled();
    shell.stop();
  });

  it("takes the section out of the address when Settings closes, leaving the rest", async () => {
    const shell = shellAt({ chat: "4", settings: "general" });
    await nextTick();
    shell.dialogs.settingsOpen.value = false;
    await nextTick();
    expect(shell.route.query).toEqual({ chat: "4" });
    shell.stop();
  });

  it("keeps the section in the address when another chat opens behind Settings", async () => {
    const shell = shellAt({ chat: "4", settings: "templates" });
    await nextTick();
    shell.router.push({ query: { chat: "5" } });
    await nextTick();
    expect([shell.dialogs.settingsOpen.value, shell.route.query]).toEqual([true, { chat: "5", settings: "templates" }]);
    shell.stop();
  });

  it("opens a bot's Recurring tasks from its link, and leaves the bot out of the address", async () => {
    const shell = shellAt({ settings: "recurring-tasks", bot: "7" });
    await nextTick();
    expect([shell.dialogs.settingsSection.value, shell.dialogs.settingsTaskBot.value]).toEqual(["recurring-tasks", "7"]);
    expect(shell.route.query).toEqual({ settings: "recurring-tasks" });
    shell.stop();
  });

  it("opens General for a section it doesn't know, and names General", async () => {
    const shell = shellAt({ settings: "nowhere" });
    await nextTick();
    expect([shell.dialogs.settingsSection.value, shell.route.query]).toEqual(["general", { settings: "general" }]);
    shell.stop();
  });
});
