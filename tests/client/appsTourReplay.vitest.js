import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The apps tour replayed from Help (D-278): the account menu's Help and support has Take the apps tour, which closes the
// menu and asks the shell's tour to run again (appsTourApi.js replays), never the server.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
// A computer's window.
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  return { useDisplay: () => ({ width: ref(1280) }) };
});

const { default: MercbotAccountMenu } = await import("../../src/components/mercbot/MercbotAccountMenu.vue");
const { replays } = await import("../../src/components/mercbot/tour/appsTourApi.js");

describe("the account menu's Take the apps tour", () => {
  it("closes the menu and asks the tour to run again, never the server", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const menu = bareMount(MercbotAccountMenu, { displayName: "Ben Rossi", initials: "BR" });
    menu.setup.menuOpen = true;
    const before = replays.value;
    menu.setup.takeAppsTour();
    expect([menu.setup.menuOpen, replays.value - before, fetch.mock.calls]).toEqual([false, 1, []]);
    menu.unmount();
    vi.unstubAllGlobals();
  });
});
