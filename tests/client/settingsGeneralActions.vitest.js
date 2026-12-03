import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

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
vi.mock("@/browser.js", () => ({ pageMediaDevices: async () => [], supportedTimeZones: () => ["Europe/Rome"] }));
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
  vi.unstubAllGlobals();
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const DOWN = Object.assign(new Error("The export service didn't answer."), { status: 503 });

describe("an action a copy adds to Settings → General", () => {
  it("that fails is passed on as a failure", async () => {
    added.answer = async () => { throw DOWN; };
    const failures = [];
    const page = bareMount(MercbotSettingsGeneral, { onFailure: (error) => failures.push(error) });
    page.setup.act(page.setup.extensions.generalActions[0]);
    await settled();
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
    await settled();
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
    await settled();
    page.setup.act(exporting);
    expect(added.runs).toEqual(["export", "export"]);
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
