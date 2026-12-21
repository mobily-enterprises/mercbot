import { computed } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { PLACE_ALERT, buttonNamed, elements, keepsFocus, rendered, wordsIn } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// Settings' Vault, Files, Website and Templates, a page's place on the home's website, and New home, while they're read
// and when they couldn't be: their shape while they load, a failed read said in place with Try again (never a blank, nor
// an empty list's words), an empty tab told apart from a search that found nothing, a question that keeps its name while
// it closes, a failure that's caught and said, controls that keep their focus while they run, and fields named by the
// words beside them. Each request is a stand-in (`api`); parts with screens of their own render nothing, its questions
// what they'd ask, and dialogs in place, as they do once open in a browser.
const api = vi.hoisted(() => ({}));
const never = vi.hoisted(() => () => new Promise(() => {}));
const routes = vi.hoisted(() => new Proxy({}, { get: (_target, name) => (...args) => (api[name] || never)(...args) }));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => ({ ...(await original()), accountApi: routes }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({ ...(await original()), storageApi: routes }));
vi.mock("../../src/components/mercbot/websitesApi.js", () => ({ websitesApi: routes }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: routes }));
vi.mock("../../src/components/mercbot/vaultPhoto.js", () => ({ photoFrom: (...args) => api.photoFrom(...args), photoFromFile: (...args) => api.photoFromFile(...args) }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({
  ...(await original()),
  useHomes: () => ({
    create: (...args) => api.createHome(...args),
    addressTaken: async (slug) => (api.taken || []).includes(slug),
    current: computed(() => ({ name: "Rossi family" })),
    manages: computed(() => true),
    load: async () => (api.homes ? api.homes() : [])
  })
}));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ push: async () => {}, replace: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotVaultImport.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotSettingsSelect.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateDraft.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      props: { modelValue: Boolean, title: { type: String, default: "" } },
      setup: (props) => () => h("div", { "data-question": props.title, "data-open": String(props.modelValue) })
    })
  };
});

const { default: MercbotSettingsVault } = await import("../../src/components/mercbot/MercbotSettingsVault.vue");
const { SEARCH_PAUSE } = await import("../../src/components/mercbot/vaultList.js");
const { default: MercbotVaultPhoto } = await import("../../src/components/mercbot/MercbotVaultPhoto.vue");
const { default: MercbotSettingsFiles } = await import("../../src/components/mercbot/MercbotSettingsFiles.vue");
const { default: MercbotSettingsWebsite } = await import("../../src/components/mercbot/MercbotSettingsWebsite.vue");
const { default: MercbotPageWebsite } = await import("../../src/components/mercbot/MercbotPageWebsite.vue");
const { default: MercbotSettingsTemplates } = await import("../../src/components/mercbot/MercbotSettingsTemplates.vue");
const { default: MercbotNewHomeDialog } = await import("../../src/components/mercbot/MercbotNewHomeDialog.vue");

const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
const refused = (message) => Object.assign(new Error(message), { status: 403 });
const PAGE = { botId: "7", path: "/files/bot/Pages/plan.html" };

/** A place rendered after `drive`, with the failures it handed the shell. */
async function place(component, props = {}, drive = () => {}) {
  const failures = [];
  const shown = await rendered(component, { onFailure: (error) => failures.push(error), ...props }, drive);
  return { ...shown, failures };
}

/** What a place shows once its first read (`start`) has failed with `error`. */
async function failed(component, call, error, props = {}, start = "load") {
  api[call] = async () => { throw error; };
  return place(component, props, (setup) => setup[start]());
}

/** What a place says while it's read: the words of its part marked busy, and its placeholders, hidden from screen readers. */
const whileRead = (html) => [wordsIn(html, /aria-busy="true"/u), elements(html, /aria-hidden="true"/u).length];
/** The words of each alert a place shows. */
const alertsIn = (html) => wordsIn(html, /role="alert"/u);

beforeEach(() => {
  for (const name of Object.keys(api)) delete api[name];
});
afterEach(() => vi.useRealTimers());

describe("Settings → Vault", () => {
  const VAULT = { items: [{ id: "1", kind: "login", label: "example.com", madeBy: "2", data: { username: "ada" } }], next: null, counts: { all: 2, login: 2, card: 0, contact: 0 } };

  it("shows its rows' shape while it's read, three rows of a real row's kind, and no empty words", async () => {
    const { html, text } = await place(MercbotSettingsVault, {}, (setup) => { setup.load(); });
    const rows = [...html.matchAll(/<li class="([^"]*)"[^>]*aria-hidden="true"[^>]*>([\s\S]*?)<\/li>/gu)];
    expect(rows.map(([, classes]) => classes)).toEqual(Array(3).fill("mb-set-row mb-vault__row mb-vault__placeholder"));
    expect(rows.map(([, , inside]) => [...inside.matchAll(/class="mb-vault__bone (mb-vault__bone--\w+)"/gu)].map(([, bone]) => bone)))
      .toEqual(Array(3).fill(["mb-vault__bone--label", "mb-vault__bone--description"]));
    expect(text).not.toContain("Nothing saved yet");
  });

  // A row is as tall as its icon buttons (Vuetify's small ones, 40px), taller than its two lines: a loading row holds a
  // button of that size, so it's a real row's height and the list doesn't move when it arrives.
  it("holds in each loading row a button the size of a real row's, which no one reaches", async () => {
    const sizing = (html) => [...html.matchAll(/<span class="mb-vault__actions">(?:<!--[^>]*-->)*<(\w+) [^>]*class="v-btn ([^"]*)"([^>]*)>/gu)]
      .map(([, tag, classes, rest]) => ({ tag, size: classes.split(" ").filter((name) => /^v-btn--(icon|size-|density-)/u.test(name)), disabled: /\sdisabled/u.test(rest) }));
    const loading = sizing((await place(MercbotSettingsVault, {}, (setup) => { setup.load(); })).html);
    api.vault = async () => VAULT;
    const [real] = sizing((await place(MercbotSettingsVault, { manages: true }, (setup) => setup.load())).html);
    expect(real.size).toEqual(["v-btn--icon", "v-btn--density-default", "v-btn--size-small"]);
    expect(loading).toEqual(Array(3).fill({ tag: "span", size: real.size, disabled: true }));
  });

  it("says it didn't load in place, with Try again, and nothing for the shell to say", async () => {
    const { html, text, failures } = await failed(MercbotSettingsVault, "vault", OFFLINE);
    expect(html).toMatch(PLACE_ALERT);
    expect(alertsIn(html)).toEqual(["The vault didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again"]);
    expect([text.includes("Nothing saved yet"), failures]).toEqual([false, []]);
  });

  it("says the server's own words when it refused the vault", async () => {
    const { html } = await failed(MercbotSettingsVault, "vault", refused("Only people in this home see its vault."));
    expect(alertsIn(html)).toEqual(["Only people in this home see its vault. Try again"]);
  });

  it("lists the items once Try again reads them", async () => {
    api.vault = async () => { throw OFFLINE; };
    const { html, text } = await place(MercbotSettingsVault, {}, async (setup) => {
      await setup.load();
      api.vault = async () => VAULT;
      await setup.load();
    });
    expect([PLACE_ALERT.test(html), text.includes("example.com")]).toEqual([false, true]);
  });

  it("says an empty tab holds none of its kind yet, and to its owners and admins how to add one, not that nothing matches", async () => {
    api.vault = async (params = {}) => (params.kind === "card" ? { items: [], next: null, counts: VAULT.counts } : VAULT);
    const emptyCards = async (props) => wordsIn((await place(MercbotSettingsVault, props, async (setup) => {
      setup.tab = "card";
      await setup.load();
    })).html, /class="mb-vault__empty"/u);
    expect(await emptyCards({ manages: true })).toEqual(["No cards saved yet. Use New item to add one."]);
    expect(await emptyCards({})).toEqual(["No cards saved yet."]);
  });

  it("says a search found nothing, with Clear search", async () => {
    api.vault = async (params = {}) => (params.q ? { items: [], next: null, counts: VAULT.counts } : VAULT);
    const { html } = await place(MercbotSettingsVault, {}, async (setup) => {
      setup.query = "bank";
      await setup.load();
    });
    expect(wordsIn(html, /class="mb-vault__empty"/u)).toEqual(["Nothing matches “bank”. Clear search"]);
  });

  it("shows the whole tab again on Clear search", async () => {
    vi.useFakeTimers();
    const asked = [];
    api.vault = async (params = {}) => {
      asked.push(params);
      return params.q ? { items: [], next: null, counts: VAULT.counts } : VAULT;
    };
    const vault = bareMount(MercbotSettingsVault, {});
    vault.setup.query = "bank";
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE);
    expect([vault.setup.items, vault.setup.emptyWords]).toEqual([[], "Nothing matches “bank”."]);
    vault.setup.clearSearch();
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE);
    expect([asked, vault.setup.query, vault.setup.items.map((item) => item.label)]).toEqual([[{}, { q: "bank" }, {}], "", ["example.com"]]);
    vault.unmount();
  });

  it("opens the New item form chosen before the Vault had shown", async () => {
    // New item's menu is in Settings' head, which shows before the Vault's own code has arrived: a kind picked then
    // is waiting for the Vault as it starts.
    const asked = [];
    const { setup } = await place(MercbotSettingsVault, { manages: true, create: "login", "onUpdate:create": (kind) => asked.push(kind) });
    expect([setup.dialog, asked]).toEqual(["login", [""]]);
  });

  it("keeps the item's name in Delete's question while it closes", async () => {
    api.vault = async () => VAULT;
    const { html } = await place(MercbotSettingsVault, {}, async (setup) => {
      await setup.load();
      setup.pendingDelete = VAULT.items[0];
      setup.pendingDelete = null;
    });
    expect(html).toContain("data-question=\"Delete example.com?\" data-open=\"false\"");
  });
});

describe("the Vault's contact photo", () => {
  it("says a camera frame that couldn't be made into a photo, instead of failing unseen", async () => {
    api.photoFrom = async () => { throw new Error("The photo couldn't be made."); };
    const reads = [];
    api.readVaultPhoto = async (photo) => { reads.push(photo); return { fields: {} }; };
    const photo = bareMount(MercbotVaultPhoto);
    photo.setup.camera = true;
    photo.setup.video = { videoWidth: 640, videoHeight: 480 };
    await expect(photo.setup.takePhoto()).resolves.toBeUndefined();
    expect([photo.setup.error, reads, photo.setup.camera]).toEqual(["That photo couldn't be taken. Try again, or upload a photo instead.", [], false]);
    photo.unmount();
  });

  it("keeps Scan with camera and Upload a photo focusable, marked unavailable, while a photo is read", async () => {
    const { html } = await place(MercbotVaultPhoto, {}, (setup) => { setup.reading = true; });
    expect([keepsFocus(buttonNamed(html, "Scan with camera")), keepsFocus(buttonNamed(html, "Upload a photo"))]).toEqual([["enabled", "true"], ["enabled", "true"]]);
  });

  it("reads one photo at a time", async () => {
    let reads = 0;
    api.readVaultPhoto = () => { reads += 1; return new Promise(() => {}); };
    api.photoFromFile = async () => new Blob(["photo"]);
    const photo = bareMount(MercbotVaultPhoto);
    photo.setup.chooseFile({ target: { files: [new Blob(["a"])], value: "a.jpg" } });
    await nextTurn();
    photo.setup.chooseFile({ target: { files: [new Blob(["b"])], value: "b.jpg" } });
    await nextTurn();
    photo.setup.startCamera();
    expect([reads, photo.setup.camera]).toEqual([1, false]);
    photo.unmount();
  });
});

describe("Settings → Files", () => {
  it("shows its choices' shape while it's read", async () => {
    const { html } = await place(MercbotSettingsFiles, {}, (setup) => { setup.read(); });
    expect(whileRead(html)).toEqual([["Where this home keeps its files"], 1]);
  });

  it("says it didn't load in place, with Try again, and nothing for the shell to say", async () => {
    const { html, failures } = await failed(MercbotSettingsFiles, "get", OFFLINE, {}, "read");
    expect(html).toMatch(PLACE_ALERT);
    expect([alertsIn(html), failures]).toEqual([["Where this home keeps its files didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again"], []]);
  });

  it("shows the choices once Try again reads them", async () => {
    api.get = async () => { throw OFFLINE; };
    const { text } = await place(MercbotSettingsFiles, {}, async (setup) => {
      await setup.read();
      api.get = async () => ({ kind: "mercbot", driveAccounts: [], webdav: true });
      await setup.read();
    });
    expect([text.includes("On Mercbot"), text.includes("didn't load")]).toEqual([true, false]);
  });
});

describe("Settings → Website", () => {
  it("shows its form's shape while it's read", async () => {
    const { html } = await place(MercbotSettingsWebsite, {}, (setup) => { setup.read(); });
    expect(whileRead(html)).toEqual([["Where this home's pages are published"], 1]);
  });

  it("says it didn't load in place, with Try again, and nothing for the shell to say", async () => {
    const { html, failures } = await failed(MercbotSettingsWebsite, "get", OFFLINE, {}, "read");
    expect(html).toMatch(PLACE_ALERT);
    expect([alertsIn(html), failures]).toEqual([["The website's settings didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again"], []]);
  });

  it("keeps Save focusable, marked unavailable, while Mercbot checks the place", async () => {
    api.get = async () => ({ website: null, canManage: true, canUseFolder: false });
    const { html } = await place(MercbotSettingsWebsite, {}, async (setup) => {
      await setup.read();
      setup.save();
    });
    expect(keepsFocus(buttonNamed(html, "Checking…"))).toEqual(["enabled", "true"]);
  });

  it("sends Remove website once, pressed again while it runs, and keeps it focusable, marked unavailable", async () => {
    api.get = async () => ({ website: { kind: "s3", baseUrl: "https://example.com/pages/", hasPages: false }, canManage: true, canUseFolder: false });
    let asked = 0;
    api.remove = () => {
      asked += 1;
      return never();
    };
    const { html } = await place(MercbotSettingsWebsite, {}, async (setup) => {
      await setup.read();
      setup.remove();
      setup.remove();
    });
    expect([asked, keepsFocus(buttonNamed(html, "Removing…"))]).toEqual([1, ["enabled", "true"]]);
  });
});

describe("a page's place on the home's website", () => {
  it("shows its row's shape while it's read", async () => {
    const { html } = await place(MercbotPageWebsite, PAGE, (setup) => { setup.read(); });
    expect(whileRead(html)).toEqual([[""], 1]);
  });

  it("says it couldn't be read in place, with Try again, never that the website isn't set up", async () => {
    const { html, text } = await failed(MercbotPageWebsite, "page", OFFLINE, PAGE, "read");
    expect(html).toMatch(PLACE_ALERT);
    expect(alertsIn(html)).toEqual(["Where this page is published couldn't be read. Couldn't reach Mercbot. Check your connection and try again. Try again"]);
    expect(text).not.toContain("Not set up");
  });

  it("keeps Publish focusable, marked unavailable, while it publishes, and publishes once", async () => {
    api.page = async () => ({ website: { baseUrl: "https://example.com/pages/" }, publication: null, canPublish: true });
    let publishes = 0;
    api.publish = () => { publishes += 1; return new Promise(() => {}); };
    const { html } = await place(MercbotPageWebsite, PAGE, async (setup) => {
      await setup.read();
      setup.publish();
      setup.publish();
    });
    expect(keepsFocus(buttonNamed(html, "Publishing…"))).toEqual(["enabled", "true"]);
    expect(publishes).toBe(1);
  });
});

describe("Settings → Templates", () => {
  it("keeps the template's tag in Delete's question while it closes", async () => {
    const dinners = { id: "4", tag: "dinners", description: "Plans dinners.", usedBy: 0 };
    api.homeTemplates = async () => ({ templates: [dinners], canManage: true });
    const { html } = await place(MercbotSettingsTemplates, {}, async (setup) => {
      await setup.load();
      setup.removing = dinners;
      setup.removing = null;
    });
    expect(html).toContain("data-question=\"Delete dinners?\" data-open=\"false\"");
  });
});

describe("New home", () => {
  it("names its field by the words above it", async () => {
    const { html } = await place(MercbotNewHomeDialog, { open: true });
    const [field] = elements(html, /id="mb-newhome-name"/u);
    expect(field["aria-label"]).toBe(undefined);
    expect(html).toMatch(/<label class="v-label v-field-label[^"]*"[^>]*for="mb-newhome-name">(?:<!--[^>]*-->)*Name your home(?:<!--[^>]*-->)*<\/label>/u);
  });

  // Its address (D-295): it follows the name until the person types one, is shown as JSKIT keeps it, is said in bold to
  // be for good, and is the one asked for; one of the person's homes has refused in place, and one JSKIT moved said.
  it("asks the home's address, saying in bold that it can't be changed", async () => {
    const { html, text } = await place(MercbotNewHomeDialog, { open: true }, (setup) => { setup.name = "The Smiths"; setup.address = "the-smiths"; });
    expect(html).toMatch(/<label class="v-label v-field-label[^"]*"[^>]*for="mb-newhome-address">(?:<!--[^>]*-->)*Web address(?:<!--[^>]*-->)*<\/label>/u);
    expect(html).toMatch(/<p class="mb-home-address__where"><span class="mb-home-address__start">\/w\/<\/span><strong>the-smiths<\/strong><\/p>/u);
    expect(text).not.toContain("Your home will be at");
    expect(html).toMatch(/<p class="mb-home-address__warning"><i [^>]*aria-hidden="true"><svg[\s\S]*?<\/i><strong>This web address can't be changed later\.<\/strong><\/p>/u);
  });

  it("makes the address follow the name until the person types one of their own", async () => {
    const dialog = bareMount(MercbotNewHomeDialog, { open: false });
    dialog.setup.open = true;
    await nextTurn();
    dialog.setup.name = "The Smiths' place";
    await nextTurn();
    const followed = dialog.setup.address;
    dialog.setup.typeAddress("smiths");
    dialog.setup.name = "Smiths";
    await nextTurn();
    expect([followed, dialog.setup.address]).toEqual(["the-smiths-place", "smiths"]);
    dialog.unmount();
  });

  it("makes the home at the address asked for, as JSKIT keeps it", async () => {
    const asked = [];
    api.createHome = async (name, slug) => { asked.push([name, slug]); return { slug }; };
    await place(MercbotNewHomeDialog, { open: true }, async (setup) => {
      setup.name = "The Smiths";
      setup.address = "Smiths Place";
      await setup.createHome();
    });
    expect(asked).toEqual([["The Smiths", "smiths-place"]]);
  });

  it("refuses an address one of the person's homes has, in place, making nothing", async () => {
    api.homes = () => [{ slug: "smiths" }];
    api.createHome = async () => { throw new Error("Nothing is made."); };
    const { setup, text } = await place(MercbotNewHomeDialog, { open: true }, async (state) => {
      state.name = "The Smiths";
      state.address = "smiths";
      await state.createHome();
    });
    expect([setup.addressProblem, setup.problem, text.includes("You already have a home at this web address.")]).toEqual(["You already have a home at this web address.", "", true]);
  });

  it("refuses an address another home anywhere has, in place, making nothing", async () => {
    api.taken = ["smiths"];
    api.createHome = async () => { throw new Error("Nothing is made."); };
    const { setup } = await place(MercbotNewHomeDialog, { open: true }, async (state) => {
      state.name = "The Smiths";
      state.address = "smiths";
      await state.createHome();
    });
    api.taken = [];
    expect([setup.addressProblem, setup.problem]).toEqual(["Another home has this web address: choose another.", ""]);
  });

  it("says the address the home got when another home had the one asked for, with Go to home", async () => {
    api.createHome = async () => ({ slug: "smiths-2" });
    const { html, text } = await place(MercbotNewHomeDialog, { open: true }, async (setup) => {
      setup.name = "The Smiths";
      setup.address = "smiths";
      await setup.createHome();
    });
    expect(text).toContain("Another home has that web address, so yours is at /w/smiths-2.");
    expect([buttonNamed(html, "Go to home") !== null, buttonNamed(html, "Cancel")]).toEqual([true, null]);
  });

  it("keeps Create home focusable, marked unavailable, while the home is made", async () => {
    api.createHome = never;
    const { html } = await place(MercbotNewHomeDialog, { open: true }, (setup) => {
      setup.name = "The Smiths";
      setup.address = "the-smiths";
      setup.createHome();
    });
    expect(keepsFocus(buttonNamed(html, "Creating…"))).toEqual(["enabled", "true"]);
  });
});
