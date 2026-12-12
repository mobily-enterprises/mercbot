import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { buttonNamed, rendered, wordsIn } from "./ssrRendered.js";

// About Mercbot's Copy version info: the version, build, channel and system go on the clipboard as four lines, the pill
// says "Copied" for 1.3 s (the dialog's own wait, on a moved clock), and a clipboard that refuses is told to the shell.
// The build's details are a stand-in (accountApi.js reads them from the build and the browser).
const build = vi.hoisted(() => ({ info: null }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  versionInfo: () => build.info
}));
// The dialog renders its content in place, as it does once it's open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { default: MercbotAboutDialog } = await import("../../src/components/mercbot/MercbotAboutDialog.vue");

const DEVELOPMENT = { version: "4.2.0", builtAt: "", channel: "development", platform: "Linux x86_64" };
const clipboard = (writeText) => vi.stubGlobal("navigator", { clipboard: { writeText } });

afterEach(() => {
  vi.useRealTimers();
});

describe("About Mercbot's Copy version info", () => {
  it("copies the version, the build, the channel and the system, one to a line", async () => {
    build.info = DEVELOPMENT;
    const copied = [];
    clipboard(async (text) => { copied.push(text); });
    const about = bareMount(MercbotAboutDialog, { modelValue: true });
    await about.setup.copy();
    about.unmount();
    expect(copied).toEqual(["Version: 4.2.0\nBuilt: development\nChannel: development\nSystem: Linux x86_64"]);
  });

  it("copies the time a release was built on its Built line", async () => {
    build.info = { ...DEVELOPMENT, version: "4.3.0", builtAt: "2026-12-01T10:00:00.000Z", channel: "stable" };
    const copied = [];
    clipboard(async (text) => { copied.push(text); });
    const about = bareMount(MercbotAboutDialog, { modelValue: true });
    await about.setup.copy();
    about.unmount();
    expect(copied).toEqual(["Version: 4.3.0\nBuilt: 2026-12-01T10:00:00.000Z\nChannel: stable\nSystem: Linux x86_64"]);
  });

  it("says Copied on its pill once copied", async () => {
    build.info = DEVELOPMENT;
    clipboard(async () => {});
    const { html } = await rendered(MercbotAboutDialog, { modelValue: true }, (setup) => setup.copy());
    expect([buttonNamed(html, "Copied") !== null, buttonNamed(html, "Copy version info")]).toEqual([true, null]);
  });

  it("says Copy version info again exactly 1.3 seconds after copying", async () => {
    build.info = DEVELOPMENT;
    clipboard(async () => {});
    vi.useFakeTimers();
    const about = bareMount(MercbotAboutDialog, { modelValue: true });
    await about.setup.copy();
    const seen = [about.setup.copied];
    await vi.advanceTimersByTimeAsync(1299);
    seen.push(about.setup.copied);
    await vi.advanceTimersByTimeAsync(1);
    seen.push(about.setup.copied);
    about.unmount();
    expect(seen).toEqual([true, true, false]);
  });

  it("tells the shell when the clipboard refuses, and never says Copied", async () => {
    build.info = DEVELOPMENT;
    const refused = new DOMException("Write permission denied.", "NotAllowedError");
    clipboard(async () => { throw refused; });
    const failures = [];
    const about = bareMount(MercbotAboutDialog, { modelValue: true, onFailure: (error) => failures.push(error) });
    await about.setup.copy();
    const copied = about.setup.copied;
    about.unmount();
    expect([failures, copied]).toEqual([[refused], false]);
  });

  it("says a development build was built as a development build, and a release by its date", async () => {
    build.info = DEVELOPMENT;
    const development = await rendered(MercbotAboutDialog, { modelValue: true });
    build.info = { ...DEVELOPMENT, builtAt: "2026-12-01T10:00:00.000Z" };
    const release = await rendered(MercbotAboutDialog, { modelValue: true });
    const lines = (html) => wordsIn(html, /class="mb-about__line"/u);
    expect([lines(development.html), lines(release.html)]).toEqual([["Version 4.2.0", "Built a development build"], ["Version 4.2.0", "Built December 1, 2026"]]);
  });
});
