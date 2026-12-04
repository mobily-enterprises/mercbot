import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// An Email account's form (plan item 14): "How to set it up" opens on the provider of the address typed, and Test tries
// what's typed with the servers once at a time, its steps shown as they answered, or what stopped it in words; Save
// waits for a test to end. The route is a stand-in whose answer each test releases; v-pending is a browser's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: { value: 1280 } }) }));
const held = vi.hoisted(() => ({ calls: [] }));
const hold = (name) => (...args) => new Promise((resolve, reject) => held.calls.push({ name, args, resolve, reject }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { enterCredentials: hold("enterCredentials"), testCredentials: hold("testCredentials") } }));
const { default: MercbotCredentialsForm } = await import("../../src/components/mercbot/MercbotCredentialsForm.vue");
const { default: MercbotSetupGuideDialog } = await import("../../src/components/mercbot/MercbotSetupGuideDialog.vue");

const EMAIL = {
  id: "email",
  name: "Email (any provider)",
  credentials: {
    help: "",
    test: true,
    fields: [{ id: "address", label: "Email address" }, { id: "password", label: "App password", secret: true }, { id: "imapHost", label: "Incoming (IMAP) server", optional: true, advanced: true }],
    setup: [
      { id: "gmail", name: "Gmail", domains: ["gmail.com"], filled: true, steps: ["Turn on 2-Step Verification.", "Make an app password."] },
      { id: "icloud", name: "iCloud Mail", domains: ["icloud.com", "me.com"], steps: ["Make an app-specific password.", "Copy it."] }
    ]
  }
};
afterEach(() => {
  held.calls = [];
});

describe("an Email account's form", () => {
  it("opens the setup guide on the provider of the address typed", () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: EMAIL, account: { id: "4" } });
    expect(page.setup.guess).toBe("");
    page.setup.values.address = "Pat@Me.com";
    expect(page.setup.guess).toBe("icloud");
    page.setup.values.address = "pat@shop.example";
    expect(page.setup.guess).toBe("");
    page.unmount();

    const guide = bareMount(MercbotSetupGuideDialog, { open: true, plugin: EMAIL, guess: "icloud" });
    expect(guide.setup.shown).toBe("icloud");
    guide.unmount();
    const first = bareMount(MercbotSetupGuideDialog, { open: true, plugin: EMAIL, guess: "" });
    expect(first.setup.shown).toBe("gmail");
    first.unmount();
  });

  it("keeps the servers behind Server settings for a provider whose servers are filled in, and shows them for any other", () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: EMAIL, account: { id: "4" } });
    const shown = () => page.setup.shownFields.map((field) => field.id);
    expect(shown()).toEqual(["address", "password"]);
    page.setup.values.address = "pat@gmail.com";
    expect([shown(), page.setup.serversNeeded]).toEqual([["address", "password"], false]);
    page.setup.serversOpen = true;
    expect(shown()).toEqual(["address", "password", "imapHost"]);
    page.setup.serversOpen = false;
    // iCloud has steps but no servers filled in here, and an unknown domain has neither: both show them at once.
    page.setup.values.address = "pat@me.com";
    expect([shown(), page.setup.serversNeeded]).toEqual([["address", "password", "imapHost"], true]);
    page.setup.values.address = "pat@shop.example";
    expect(page.setup.serversNeeded).toBe(true);
    page.unmount();
  });

  it("tests once at a time, shows each step, and Save waits for the test", async () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: EMAIL, account: { id: "4" } });
    Object.assign(page.setup.values, { address: "pat@gmail.com", password: "abcd" });
    page.setup.test();
    page.setup.test();
    page.setup.save();
    expect(held.calls.map((call) => call.name)).toEqual(["testCredentials"]);
    expect(held.calls[0].args).toEqual(["4", { address: "pat@gmail.com", password: "abcd", imapHost: "" }]);
    const steps = [{ id: "read", ok: true, words: "Signed in to imap.gmail.com to read your mail." }, { id: "send", ok: false, words: "smtp.gmail.com wants an app password." }];
    held.calls[0].resolve({ ok: false, steps });
    await nextTurn();
    expect([page.setup.testing, page.setup.tested.steps]).toEqual([false, steps]);

    // A test that didn't run says why, and clears what an earlier test showed.
    page.setup.test();
    held.calls[1].reject(Object.assign(new Error("That's 5 tests in 10 minutes: wait a few minutes before testing again."), { status: 429 }));
    await nextTurn();
    expect(page.setup.tested).toBe(null);
    expect(page.setup.problem).toBe("That's 5 tests in 10 minutes: wait a few minutes before testing again.");
    page.unmount();
  });

  it("shows a test's results only for the values tested, says each step's outcome in words, and holds Save while a test runs", async () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: EMAIL, account: { id: "4" } });
    Object.assign(page.setup.values, { address: "pat@gmail.com", password: "abcd" });
    page.setup.test();
    expect(page.setup.saveHeld).toBe(true);
    const steps = [{ id: "read", ok: true, words: "Signed in to read." }, { id: "send", ok: false, words: "smtp.gmail.com wants an app password." }];
    held.calls[0].resolve({ ok: false, steps });
    await nextTurn();
    expect(page.setup.saveHeld).toBe(false);
    expect(steps.map(page.setup.stepWords)).toEqual(["Done: Signed in to read.", "Failed: smtp.gmail.com wants an app password."]);
    page.setup.values.password = "efgh";
    await nextTurn();
    expect(page.setup.tested).toBe(null);
    page.unmount();
  });
});
