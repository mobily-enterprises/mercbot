import { effectScope, nextTick } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { describe, expect, it } from "vitest";
import { useShellDialogs } from "../../src/components/mercbot/useShellDialogs.js";
import { nextTurn } from "./settle.js";

// Settings links to the places its recurring tasks run: a task's chat or app opens there and Settings closes. Closing
// takes Settings out of the address, so it must not replace the address under Settings while the place's own navigation
// is still on its way, or the person stays where they were (the owner's Preview, 20 Dec 2026: Open chat closed Settings
// and showed the same chat). A real router, since only its navigations take time.

async function shellAt(query) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/", component: { render: () => null } }] });
  await router.push({ path: "/", query });
  await router.isReady();
  const route = { get query() { return router.currentRoute.value.query; } };
  const scope = effectScope();
  const dialogs = scope.run(() => useShellDialogs({ route, router }));
  await nextTick();
  return { dialogs, router, stop: () => scope.stop() };
}
// Settings' own replace of the address after the place's navigation isn't awaited (leaveSettings): a router's navigation
// is promises alone, so one turn of the event loop lets it, and anything it starts, finish.
const settled = nextTurn;

describe("leaving Settings for a recurring task's place", () => {
  it("opens the task's chat, with Settings closed and gone from the address", async () => {
    const shell = await shellAt({ chat: "5", settings: "recurring-tasks" });
    await shell.dialogs.leaveSettings(() => shell.router.push({ query: { chat: "1" } }));
    await settled();
    expect([shell.dialogs.settingsOpen.value, shell.router.currentRoute.value.query]).toEqual([false, { chat: "1" }]);
    shell.stop();
  });

  it("takes Settings out of the address when the place is the one shown already", async () => {
    const shell = await shellAt({ chat: "5", settings: "recurring-tasks" });
    await shell.dialogs.leaveSettings(() => undefined);
    await settled();
    expect([shell.dialogs.settingsOpen.value, shell.router.currentRoute.value.query]).toEqual([false, { chat: "5" }]);
    shell.stop();
  });
});
