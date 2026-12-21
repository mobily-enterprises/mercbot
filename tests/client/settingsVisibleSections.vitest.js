import { effectScope, nextTick, reactive, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { promiseSteps } from "./settle.js";

// A Settings section a copy built on Mercbot adds for some people only (extensions.js settingsSections with `visible`):
// opening it by name (openSettings, as a notice or the account menu does), by its address (?settings=<value>) or from
// the search palette shows it when its `visible` answers yes for this person, and All settings when it answers no, as
// for a section Settings hasn't got. Mercbot's own sections open as they always did, asking nothing. The copy's section
// is a stand-in whose answer the test sets.
const plan = vi.hoisted(() => ({ answer: () => Promise.resolve(true), asked: [] }));
vi.mock("../../src/components/mercbot/extensions.js", async (importOriginal) => {
  const { default: own } = await importOriginal();
  return {
    default: {
      ...own,
      settingsSections: [{
        value: "plan",
        title: "Plan",
        icon: "$star",
        visible: (...args) => {
          plan.asked.push(args);
          return plan.answer();
        }
      }]
    }
  };
});
const { useShellDialogs } = await import("../../src/components/mercbot/useShellDialogs.js");
const { usePaletteRunner } = await import("../../src/components/mercbot/usePaletteRunner.js");
const { paletteCommands } = await import("../../src/components/mercbot/paletteEntries.js");
const { SETTINGS_SECTIONS } = await import("../../src/components/mercbot/settingsSections.js");

/** The shell's dialogs at `query` for an owner of the home, its route and router stand-ins recording each call, and its palette closed. */
function shellAt(query) {
  const route = reactive({ query });
  const go = (to) => {
    route.query = to.query;
  };
  const router = { push: vi.fn(go), replace: vi.fn(go) };
  const paletteOpen = ref(false);
  const scope = effectScope();
  const dialogs = scope.run(() => useShellDialogs({ route, router, paletteOpen, manages: ref(true) }));
  return { dialogs, route, paletteOpen, stop: () => scope.stop() };
}

/** The palette's Settings rows' titles, as the shell gives them to the palette. */
const paletteSettings = (dialogs) => paletteCommands({ settingsSections: dialogs.settingsSections.value, theme: "system" })
  .filter((command) => command.category === "Settings")
  .map((command) => command.title);

/** The palette's row `id` run as the shell runs it. */
function runFromPalette(dialogs, id) {
  const { runPaletteEntry } = usePaletteRunner({ openSettings: dialogs.openSettings });
  return runPaletteEntry({ id });
}

beforeEach(() => {
  plan.answer = () => Promise.resolve(true);
  plan.asked = [];
});

describe("a section a copy adds for some people", () => {
  it("opens by name when its visible answers yes, asked as Settings asks it", async () => {
    const shell = shellAt({});
    shell.dialogs.openSettings("plan");
    await promiseSteps();
    expect([shell.dialogs.settingsOpen.value, shell.dialogs.settingsSection.value, plan.asked]).toEqual([true, "plan", [[]]]);
    shell.stop();
  });

  it("opens All settings by name when its visible answers no", async () => {
    plan.answer = () => Promise.resolve(false);
    const shell = shellAt({});
    shell.dialogs.openSettings("plan");
    await promiseSteps();
    expect([shell.dialogs.settingsOpen.value, shell.dialogs.settingsSection.value]).toEqual([true, ""]);
    shell.stop();
  });

  it("opens All settings by name when its visible fails, and asks again the next time", async () => {
    plan.answer = () => Promise.reject(new Error("Service unavailable"));
    const shell = shellAt({});
    shell.dialogs.openSettings("plan");
    await promiseSteps();
    expect(shell.dialogs.settingsSection.value).toBe("");
    plan.answer = () => Promise.resolve(true);
    shell.dialogs.openSettings("plan");
    await promiseSteps();
    expect([shell.dialogs.settingsSection.value, plan.asked.length]).toEqual(["plan", 2]);
    shell.stop();
  });

  it("stays on the section the person chose while its visible was answering no", async () => {
    let answer;
    plan.answer = () => new Promise((resolve) => (answer = resolve));
    const shell = shellAt({});
    shell.dialogs.openSettings("plan");
    shell.dialogs.settingsSection.value = "vault";
    answer(false);
    await promiseSteps();
    expect(shell.dialogs.settingsSection.value).toBe("vault");
    shell.stop();
  });

  it("opens from its address when its visible answers yes, which stays in the address", async () => {
    const shell = shellAt({ chat: "4", settings: "plan" });
    await promiseSteps();
    expect([shell.dialogs.settingsOpen.value, shell.dialogs.settingsSection.value, shell.route.query]).toEqual([true, "plan", { chat: "4", settings: "plan" }]);
    shell.stop();
  });

  it("opens All settings from its address when its visible answers no, the address a bare ?settings", async () => {
    plan.answer = () => Promise.resolve(false);
    const shell = shellAt({ chat: "4", settings: "plan" });
    await promiseSteps();
    expect([shell.dialogs.settingsOpen.value, shell.dialogs.settingsSection.value, shell.route.query]).toEqual([true, "", { chat: "4", settings: null }]);
    shell.stop();
  });

  it("is a palette row once the palette opens and its visible answers yes, and opens from it", async () => {
    const shell = shellAt({});
    expect([paletteSettings(shell.dialogs).includes("Settings: Plan"), plan.asked.length]).toEqual([false, 0]);
    shell.paletteOpen.value = true;
    await promiseSteps();
    expect(paletteSettings(shell.dialogs)).toEqual([...SETTINGS_SECTIONS.map((section) => `Settings: ${section.title}`), "Settings: Plan"]);
    await runFromPalette(shell.dialogs, "settings:plan");
    await promiseSteps();
    expect([shell.dialogs.settingsOpen.value, shell.dialogs.settingsSection.value, plan.asked.length]).toEqual([true, "plan", 1]);
    shell.stop();
  });

  it("is no palette row when its visible answers no, and a row chosen from before opens All settings", async () => {
    plan.answer = () => Promise.resolve(false);
    const shell = shellAt({});
    shell.paletteOpen.value = true;
    await promiseSteps();
    expect(paletteSettings(shell.dialogs)).toEqual(SETTINGS_SECTIONS.map((section) => `Settings: ${section.title}`));
    await runFromPalette(shell.dialogs, "settings:plan");
    await promiseSteps();
    expect([shell.dialogs.settingsOpen.value, shell.dialogs.settingsSection.value]).toEqual([true, ""]);
    shell.stop();
  });
});

describe("Mercbot's own sections, beside a section a copy adds for some people", () => {
  it("open at once by name, by address and from the palette, asking the copy's section nothing", async () => {
    const shell = shellAt({ settings: "vault" });
    await nextTick();
    const fromAddress = shell.dialogs.settingsSection.value;
    shell.dialogs.openSettings("files");
    const byName = shell.dialogs.settingsSection.value;
    await runFromPalette(shell.dialogs, "settings:usage");
    expect([fromAddress, byName, shell.dialogs.settingsSection.value, plan.asked.length]).toEqual(["vault", "files", "usage", 0]);
    shell.stop();
  });

  it("leave a section Settings hasn't got to All settings, by name and by address", async () => {
    const shell = shellAt({ settings: "nowhere" });
    await nextTick();
    const fromAddress = shell.dialogs.settingsSection.value;
    shell.dialogs.openSettings("vault");
    shell.dialogs.openSettings("elsewhere");
    expect([fromAddress, shell.dialogs.settingsSection.value, plan.asked.length]).toEqual(["", "", 0]);
    shell.stop();
  });
});
