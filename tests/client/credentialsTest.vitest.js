import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { elements, rendered, textOf } from "./ssrRendered.js";

// An Email account's form (plan item 14): "How to set it up" opens on the provider of the address typed, and Test tries
// what's typed with the servers once at a time, its steps shown as they answered, or what stopped it in words; Save
// waits for a test to end. The route is a stand-in whose answer each test releases; v-pending is a browser's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ width: { value: 1280 } }) }));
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
  it("guesses the provider from the address typed", () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: EMAIL, account: { id: "4" } });
    const guesses = [page.setup.guess];
    page.setup.values.address = "Pat@Me.com";
    guesses.push(page.setup.guess);
    page.setup.values.address = "pat@shop.example";
    guesses.push(page.setup.guess);
    expect(guesses).toEqual(["", "icloud", ""]);
    page.unmount();
  });

  it("opens the setup guide on the provider guessed, and on the first one when none is", () => {
    const guide = bareMount(MercbotSetupGuideDialog, { open: true, plugin: EMAIL, guess: "icloud" });
    const first = bareMount(MercbotSetupGuideDialog, { open: true, plugin: EMAIL, guess: "" });
    expect([guide.setup.shown, first.setup.shown]).toEqual(["icloud", "gmail"]);
    guide.unmount();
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

  /** The form for Pat's Gmail address, its password typed. */
  const typed = () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: EMAIL, account: { id: "4" } });
    Object.assign(page.setup.values, { address: "pat@gmail.com", password: "abcd" });
    return page;
  };
  const STEPS = [{ id: "read", ok: true, words: "Signed in to imap.gmail.com to read your mail." }, { id: "send", ok: false, words: "smtp.gmail.com wants an app password." }];

  it("tests once at a time, a second Test while one runs asking nothing more", () => {
    const page = typed();
    page.setup.test();
    page.setup.test();
    expect(held.calls.map((call) => [call.name, call.args])).toEqual([["testCredentials", ["4", { address: "pat@gmail.com", password: "abcd", imapHost: "" }]]]);
    page.unmount();
  });

  it("shows each step the test took once it's done", async () => {
    const page = typed();
    page.setup.test();
    held.calls[0].resolve({ ok: false, steps: STEPS });
    await nextTurn();
    expect([page.setup.testing, page.setup.tested.steps]).toEqual([false, STEPS]);
    page.unmount();
  });

  it("says why a test didn't run, in the server's words, and clears what an earlier test showed", async () => {
    const page = typed();
    page.setup.test();
    held.calls[0].resolve({ ok: false, steps: STEPS });
    await nextTurn();
    page.setup.test();
    held.calls[1].reject(Object.assign(new Error("That's 5 tests in 10 minutes: wait a few minutes before testing again."), { status: 429 }));
    await nextTurn();
    expect([page.setup.tested, page.setup.problem]).toEqual([null, "That's 5 tests in 10 minutes: wait a few minutes before testing again."]);
    page.unmount();
  });

  it("shows a test's results only for the values tested, and holds Save while a test runs", async () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: EMAIL, account: { id: "4" } });
    Object.assign(page.setup.values, { address: "pat@gmail.com", password: "abcd" });
    page.setup.test();
    expect(page.setup.saveHeld).toBe(true);
    const steps = [{ id: "read", ok: true, words: "Signed in to read." }, { id: "send", ok: false, words: "smtp.gmail.com wants an app password." }];
    held.calls[0].resolve({ ok: false, steps });
    await nextTurn();
    expect([page.setup.saveHeld, page.setup.tested?.steps]).toEqual([false, steps]);
    page.setup.values.password = "efgh";
    await nextTurn();
    expect(page.setup.tested).toBe(null);
    page.unmount();
  });

  it("drops a test's answer when what's typed changed while it ran", async () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: EMAIL, account: { id: "4" } });
    Object.assign(page.setup.values, { address: "pat@gmail.com", password: "abcd" });
    page.setup.test();
    page.setup.values.password = "efgh";
    await nextTurn();
    held.calls[0].resolve({ ok: true, steps: [{ id: "read", ok: true, words: "Signed in to read." }] });
    await nextTurn();
    expect([page.setup.tested, page.setup.testing]).toEqual([null, false]);
    page.unmount();
  });

  it("opens a CalDAV account's setup guide on the provider of the username or the server typed", () => {
    const CALDAV = {
      id: "caldav",
      name: "CalDAV calendar",
      credentials: {
        help: "",
        fields: [{ id: "server", label: "Calendar server" }, { id: "username", label: "Username" }, { id: "password", label: "App password", secret: true }],
        setup: [
          { id: "icloud", name: "iCloud", domains: ["icloud.com", "me.com", "mac.com"], steps: ["Make an app-specific password."] },
          { id: "fastmail", name: "Fastmail", domains: ["fastmail.com", "fastmail.fm"], steps: ["Make an app password."] },
          { id: "other", name: "Another provider", steps: ["Find its CalDAV address."] }
        ]
      }
    };
    const page = bareMount(MercbotCredentialsForm, { plugin: CALDAV, account: { id: "5" } });
    page.setup.values.username = "pat@fastmail.com";
    expect(page.setup.guess).toBe("fastmail");
    page.setup.values.username = "pat";
    page.setup.values.server = "https://caldav.icloud.com/";
    expect(page.setup.guess).toBe("icloud");
    page.setup.values.server = "cloud.example.com/remote.php/dav";
    expect(page.setup.guess).toBe("");
    page.unmount();
  });

  it("opens a DAV account's setup guide on a provider known by its server's path, as Nextcloud's /remote.php/dav is", () => {
    const DAV = (id) => {
      const plugin = JSON.parse(readFileSync(new URL(`../../plugins/${id}/plugin.json`, import.meta.url), "utf8"));
      return { ...plugin, credentials: { help: "", ...plugin.credentials } };
    };
    for (const id of ["caldav", "carddav"]) {
      const page = bareMount(MercbotCredentialsForm, { plugin: DAV(id), account: { id: "5" } });
      page.setup.values.server = "https://cloud.example.com/remote.php/dav";
      expect(page.setup.guess, id).toBe("nextcloud");
      page.setup.values.server = "cloud.example.com/remote.php/dav/";
      expect(page.setup.guess, id).toBe("nextcloud");
      page.setup.values.server = "https://dav.example.com/caldav";
      expect(page.setup.guess, id).toBe("");
      page.unmount();
    }
  });
});

// The app's own page for making credentials, at the address typed (Sedna's, plugin.json `credentials.page`): typed into
// its link's host, so only one DNS label makes a link, never another site's address put together from what's typed.
describe("a Sedna account's form", () => {
  const SEDNA = () => {
    const plugin = JSON.parse(readFileSync(new URL("../../plugins/sedna/plugin.json", import.meta.url), "utf8"));
    return { ...plugin, credentials: { help: "", ...plugin.credentials } };
  };

  it("links to the credentials page at the Sedna address typed", () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: SEDNA(), account: { id: "6" } });
    page.setup.values.tenant = " Acme-Shipping ";
    expect(page.setup.page).toEqual({
      label: "Open Sedna's API Credential Management page",
      url: "https://acme-shipping.sednanetwork.com/platform/settings/api-credential-management"
    });
    page.unmount();
  });

  it("makes no link from an address that isn't one name, so it never leads to another site", () => {
    const page = bareMount(MercbotCredentialsForm, { plugin: SEDNA(), account: { id: "6" } });
    for (const typed of ["elsewhere.example/x#", "elsewhere.example", "user@elsewhere.example", "-acme", "acme-"]) {
      page.setup.values.tenant = typed;
      expect(page.setup.page, typed).toBe(null);
    }
    page.unmount();
  });
});

// "How to set it up"'s providers are tabs (role="tablist"), so the keyboard moves between them as WAI-ARIA's tabs do: the
// arrow keys to the one before or after, round from either end, Home and End to the first and last, each shown as it
// takes the focus; any other key is left alone. The tabs are stand-ins that note being focused.
describe("the setup guide's providers", () => {
  const THREE = { id: "caldav", name: "CalDAV calendar", credentials: { setup: [{ id: "icloud", name: "iCloud", steps: ["a"] }, { id: "fastmail", name: "Fastmail", steps: ["b"] }, { id: "other", name: "Another provider", steps: ["c"] }] } };

  it("move with the arrow keys, Home and End, showing and focusing the provider reached", () => {
    const guide = bareMount(MercbotSetupGuideDialog, { open: true, plugin: THREE, guess: "" });
    const focused = [];
    const tabs = THREE.credentials.setup.map((provider) => ({ focus: () => focused.push(provider.id) }));
    const press = (key, index) => {
      const event = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, currentTarget: { parentElement: { children: tabs } } };
      guide.setup.moveTab(event, index);
      return [guide.setup.shown, event.defaultPrevented];
    };
    expect([press("ArrowRight", 0), press("ArrowRight", 2), press("ArrowLeft", 0), press("Home", 2), press("End", 0), press("ArrowLeft", 2), press("a", 1)]).toEqual([
      ["fastmail", true],
      ["icloud", true],
      ["other", true],
      ["icloud", true],
      ["other", true],
      ["fastmail", true],
      ["fastmail", false]
    ]);
    expect(focused).toEqual(["fastmail", "icloud", "other", "icloud", "other", "fastmail"]);
    guide.unmount();
  });
});

// A calendar feed's link (plan item 11) is typed into a field the person sees, as a web address, and saved with "Save
// link"; a secret field stays hidden, as a password is, and its form saves with "Save credentials". The server keeps
// both sealed whichever the field.
describe("a credentials form's fields and its Save", () => {
  const FEED = () => {
    const plugin = JSON.parse(readFileSync(new URL("../../plugins/ics-feed/plugin.json", import.meta.url), "utf8"));
    return { ...plugin, credentials: { help: "", ...plugin.credentials } };
  };
  const formOf = async (plugin) => {
    const { html } = await rendered(MercbotCredentialsForm, { plugin, account: { id: "7" } });
    return {
      inputs: elements(html, /^<input\b/u).filter((input) => input.type !== "hidden").map((input) => input.type),
      buttons: [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => textOf(inside))
    };
  };

  it("shows a calendar feed's link as a web address, saved with Save link", async () => {
    expect(await formOf(FEED())).toEqual({ inputs: ["url"], buttons: ["How to set it up", "Cancel", "Save link"] });
  });

  it("hides a secret field, saved with Save credentials", async () => {
    expect(await formOf({ id: "email", name: "Email", credentials: { help: "", fields: [{ id: "password", label: "App password", secret: true }] } }))
      .toEqual({ inputs: ["password"], buttons: ["Cancel", "Save credentials"] });
  });
});
