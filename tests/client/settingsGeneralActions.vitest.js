import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { elements, rendered, wordsIn } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// Settings → General's buttons a copy built on Mercbot adds (extensions.js generalActions) and Settings → About's Copy
// version: a press that fails is told, never lost. An added action that fails is passed on as a failure (the shell's
// snackbar); it runs once however often it's pressed meanwhile. A version the browser wouldn't copy says so in place.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const added = vi.hoisted(() => ({ runs: [], answer: null }));
vi.mock("../../src/components/mercbot/extensions.js", () => ({
  default: {
    aboutUpdates: null,
    generalActions: [
      { title: "Export my data", run: () => (added.runs.push("export"), added.answer()) },
      { title: "Leave the beta", confirm: { title: "Leave the beta?", label: "Leave" }, run: () => (added.runs.push("leave"), added.answer()) }
    ]
  }
}));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const zones = vi.hoisted(() => ({ list: ["Europe/Rome"] }));
vi.mock("@/browser.js", () => ({ pageMediaDevices: async () => [], supportedTimeZones: () => zones.list }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref } = await vi.importActual("vue");
  return { useHomes: () => ({ current: ref(null), manages: ref(false), load: async () => {} }) };
});
vi.mock("../../src/components/mercbot/MercbotSettingsNotifications.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: { settings: async () => ({}) },
  versionInfo: () => ({ version: "1.4.0" })
}));
const { default: MercbotSettingsGeneral } = await import("../../src/components/mercbot/MercbotSettingsGeneral.vue");
const { default: MercbotSettingsAbout } = await import("../../src/components/mercbot/MercbotSettingsAbout.vue");

afterEach(() => {
  added.runs = [];
  zones.list = ["Europe/Rome"];
  vi.restoreAllMocks();
});
const DOWN = Object.assign(new Error("The export service didn't answer."), { status: 503 });

describe("an action a copy adds to Settings → General", () => {
  it("that fails is passed on as a failure", async () => {
    added.answer = async () => { throw DOWN; };
    const failures = [];
    const page = bareMount(MercbotSettingsGeneral, { onFailure: (error) => failures.push(error) });
    page.setup.act(page.setup.extensions.generalActions[0]);
    await nextTurn();
    expect(failures).toEqual([DOWN]);
    page.unmount();
  });

  it("that asks first, and then fails, is passed on as a failure too", async () => {
    added.answer = async () => { throw DOWN; };
    const failures = [];
    const page = bareMount(MercbotSettingsGeneral, { onFailure: (error) => failures.push(error) });
    page.setup.act(page.setup.extensions.generalActions[1]);
    expect(added.runs).toEqual([]);
    page.setup.run(page.setup.confirming);
    await nextTurn();
    expect([added.runs, failures]).toEqual([["leave"], [DOWN]]);
    page.unmount();
  });

  it("runs once while it runs, however often it's pressed", async () => {
    let finish;
    added.answer = () => new Promise((resolve) => { finish = resolve; });
    const page = bareMount(MercbotSettingsGeneral, {});
    const exporting = page.setup.extensions.generalActions[0];
    page.setup.act(exporting);
    page.setup.act(exporting);
    expect([added.runs, page.setup.running]).toEqual([["export"], "Export my data"]);
    finish();
    await nextTurn();
    page.setup.act(exporting);
    expect(added.runs).toEqual(["export", "export"]);
    page.unmount();
  });
});

describe("Settings → General's time zones", () => {
  it("makes no zone's clock as it opens, only the one whose time is read", () => {
    zones.list = Intl.supportedValuesOf("timeZone");
    const Real = Intl.DateTimeFormat;
    const clocks = [];
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function made(locale, options) {
      if (options?.timeZone) clocks.push(options.timeZone);
      return new Real(locale, options);
    });
    const page = bareMount(MercbotSettingsGeneral, {});
    const options = page.setup.timeZones;
    expect(options.find((option) => option.value === "auto").label).toMatch(/^Auto-detect \(/u);
    expect([options.length, clocks.length]).toEqual([zones.list.length + 1, 0]);
    const rome = options.find((option) => option.value === "Europe/Rome");
    expect(rome.hint).toBe(new Real(undefined, { timeZone: "Europe/Rome", hour: "numeric", minute: "2-digit" }).format(page.setup.now));
    expect(clocks).toEqual(["Europe/Rome"]);
    page.unmount();
  });
});

describe("Settings → About's Copy version", () => {
  it("says in place when the browser wouldn't copy it", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => { throw new Error("NotAllowedError"); } } });
    const told = [];
    const page = bareMount(MercbotSettingsAbout, { onNotify: (text) => told.push(text) });
    await page.setup.copy();
    expect([told, page.setup.copyProblem]).toEqual([[], "Couldn't copy. Select the version to copy it."]);
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
    await page.setup.copy();
    expect([told, page.setup.copyProblem]).toEqual([["Version copied"], ""]);
    page.unmount();
  });
});

describe("Settings → General's words", () => {
  it("call the zone the bots' times are in a time zone, two words, as the bots and help do", async () => {
    const { html } = await rendered(MercbotSettingsGeneral);
    // The Bots group's one row: its label, and the name of the list it chooses from.
    const bots = html.split('<p class="mb-set-group">Bots</p>')[1] ?? "";
    expect([wordsIn(bots, /class="mb-set-row__label"/u), elements(bots, /class="mb-select"/u).map((select) => select["aria-label"])]).toEqual([["Time zone"], ["Time zone"]]);
    expect(html).not.toContain("Timezone");
  });
});
