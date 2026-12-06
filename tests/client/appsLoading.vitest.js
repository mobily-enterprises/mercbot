import { describe, expect, it, vi } from "vitest";
import { PLACE_ALERT, rendered, textOf } from "./ssrRendered.js";

// Connect apps while its list is on its way: the loading state shows, never the sentences of an empty list, which are
// only for a home whose answer really is empty.
const list = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  // The list's answer: held open (a promise that never settles) or given.
  pluginsApi: new Proxy({ list: () => list.answer }, { get: (api, name) => api[name] || (async () => ({})) }),
  openSignIn: () => {}
}));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
// The modal's dialog renders its content in place, as it does once it's open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));

const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");

/** Connect apps open on the page `props` name, rendered once `drive` has done with its state; its HTML and words. */
const modal = (props, drive) => rendered(MercbotAppsModal, { modelValue: true, ...props }, drive);
/** Waits until the list's read has answered (or failed). */
const listRead = (setup) => vi.waitFor(() => expect(setup.loaded).toBe(true));

const EMPTY_SENTENCES = ["No apps added yet.", "Skills your bots learn will show up here.", "Nothing here yet."];
/** The sentences of an empty list `html` shows. */
const emptySentences = (html) => EMPTY_SENTENCES.filter((sentence) => html.includes(sentence));

describe("Connect apps while its list loads", () => {
  it("shows the loading state on Your apps and skills, and none of the empty sentences", async () => {
    list.answer = new Promise(() => {});
    const { html } = await modal({ startPage: "manage" });
    expect(html).toContain("Your apps and skills");
    expect(html).toContain("mb-apps-modal__skeleton");
    expect(emptySentences(html)).toEqual([]);
  });

  it("names the way to Your apps and skills while the list loads, and with how many are connected once it's in", async () => {
    const summary = (html) => / aria-label="([^"]*)"/u.exec(/<button[^>]*class="mb-apps-modal__summary"[^>]*>/u.exec(html)?.[0] || "")?.[1];
    list.answer = new Promise(() => {});
    expect(summary((await modal({})).html)).toBe("Your apps and skills");
    list.answer = Promise.resolve({ plugins: [], skills: [] });
    expect(summary((await modal({}, listRead)).html)).toBe("Your apps and skills: 0 connected");
  });

  it("lists what a search finds as a group named Search results, of buttons, never a list box of options", async () => {
    const gmail = { id: "gmail", name: "Gmail", description: "Read and send mail.", category: "Communication", skills: [], accounts: [] };
    list.answer = Promise.resolve({ plugins: [gmail], skills: [] });
    const { html } = await modal({}, async (setup) => {
      await listRead(setup);
      setup.query = "mail";
    });
    const group = /<div[^>]*class="mb-apps-modal__results"[^>]*>([\s\S]*)/u.exec(html);
    expect([/ role="([^"]*)"/u.exec(group?.[0] || "")?.[1], / aria-label="([^"]*)"/u.exec(group?.[0] || "")?.[1]]).toEqual(["group", "Search results"]);
    // Its buttons, up to the field's end (the group closes inside the search field's box).
    const inside = group[1].split("mb-apps-modal__templates")[0];
    expect([...inside.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, words]) => textOf(words))).toEqual(["Gmail"]);
    expect([html.includes('role="listbox"'), html.includes('role="option"')]).toEqual([false, false]);
  });

  it("shows the loading state on the catalogue, with no empty section", async () => {
    list.answer = new Promise(() => {});
    const { html } = await modal({});
    expect(html).toContain("mb-apps-modal__skeleton");
    expect(emptySentences(html)).toEqual([]);
  });
});

describe("An app's tools", () => {
  const gmail = {
    id: "gmail", name: "Gmail", category: "Email", installed: true, skills: [], credentials: null,
    info: { capabilities: "Read and send email", developer: "Google", website: "" },
    accounts: [{ id: "7", status: "connected", label: "pat@example.com" }],
    actions: [{ id: "send", name: "Send email", enabled: true }, { id: "read", name: "Read email", enabled: false }]
  };

  /** The app's page with its Tools open, for someone who manages the home or not. */
  async function tools(managesHome) {
    list.answer = Promise.resolve({ plugins: [gmail], skills: [], managesHome });
    const { html } = await modal({ appId: "gmail" }, async (setup) => {
      await vi.waitFor(() => expect(setup.current?.id).toBe("gmail"));
      setup.toolsOpen = true;
    });
    return html;
  }

  it("are switched by the home's owners and admins; a member sees each one's state and who can switch it, as the server says", async () => {
    const owner = await tools(true);
    expect(owner.match(/role="switch"/gu)).toHaveLength(2);
    expect(owner).not.toContain("aria-disabled");
    expect(owner).not.toContain("An owner or admin of the home switches its tools.");
    const member = await tools(false);
    expect(member.match(/role="switch"/gu)).toHaveLength(2);
    expect(member.match(/aria-disabled="true"/gu)).toHaveLength(2);
    expect(member).toContain("An owner or admin of the home switches its tools.");
  });
});

// Connect apps is a dialog named by the page it shows, and each app's badge (D-33) shows its word to everyone ("Beta",
// "Tested", "Works well", never a glyph such as "b") and says what it means to a screen reader.
describe("Connect apps for a screen reader", () => {
  const notion = { id: "notion", name: "Notion", category: "Productivity", badge: "b", installed: false, skills: [], accounts: [], actions: [], info: {} };

  /** The dialog's opening tag on the page `props` opens. */
  async function dialogOf(props) {
    list.answer = Promise.resolve({ plugins: [notion], skills: [], managesHome: true });
    return (await modal(props, listRead)).html;
  }

  it("names the dialog by its page: Connect apps, Your apps and skills, or the app open", async () => {
    expect(await dialogOf({})).toMatch(/<div class="mb-apps-modal[^"]*" role="dialog" aria-label="Connect apps">/u);
    expect(await dialogOf({ startPage: "manage" })).toMatch(/<div class="mb-apps-modal[^"]*" role="dialog" aria-label="Your apps and skills">/u);
    expect(await dialogOf({ appId: "notion" })).toMatch(/<div class="mb-apps-modal[^"]*" role="dialog" aria-label="Notion">/u);
  });

  it("shows a Beta app's badge as its word, with what it means as its name, on the app's page, and not on every catalogue row", async () => {
    const badge = /<span class="mb-badge" role="img" aria-label="Beta: built, not yet tested by hand" title="Beta: built, not yet tested by hand">Beta<\/span>/gu;
    // The catalogue lists Notion twice (under Recommended for you and in its category), with no Beta: it tells no row
    // apart (UX pass).
    expect((await dialogOf({})).match(badge)).toBeNull();
    expect((await dialogOf({ appId: "notion" })).match(badge)).toHaveLength(1);
  });
});

// Connect apps whose list didn't load: it says so in place, in the server's words when it refused, with Try again,
// never the sentences of an empty list, nor a skill "deleted" that was only not read.
describe("Connect apps when its list didn't load", () => {
  /** The page `props` opens once the list's read has failed with `error`, and the failures handed to the shell. */
  async function failedWith(error, props = {}) {
    list.answer = Promise.reject(error);
    list.answer.catch(() => {});
    const failures = [];
    const { html, text } = await modal({ onFailure: (cause) => failures.push(cause), ...props }, listRead);
    return { html, text, failures };
  }

  it("says so on the catalogue and on Your apps and skills, with Try again, and none of the empty sentences", async () => {
    const offline = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    for (const props of [{}, { startPage: "manage" }]) {
      const { html, text, failures } = await failedWith(offline, props);
      expect(html).toMatch(PLACE_ALERT);
      expect(text).toContain("Your apps and skills didn't load. Try again");
      expect([emptySentences(html), html.includes("mb-apps-modal__skeleton"), failures]).toEqual([[], false, []]);
    }
  });

  it("says the server's refusal when it refused", async () => {
    const { text } = await failedWith(Object.assign(new Error("Only the home's people can see its apps."), { status: 403 }));
    expect(text).toContain("Only the home's people can see its apps. Try again");
  });

  it("doesn't say a linked skill was deleted when the list didn't load", async () => {
    const { html } = await failedWith(Object.assign(new TypeError("Failed to fetch"), { status: 0 }), { skillId: "s1" });
    expect(html).not.toContain("That skill has been deleted.");
  });
});

// Connect apps calls what it lists apps, never by the code's word for them (User experience pass): its search's
// heading, and Your apps and skills' Show all.
describe("Connect apps' words for what it lists", () => {
  const app = (index) => ({ id: `app${index}`, name: `App ${index}`, category: "Productivity", badge: "b", installed: true, connectors: [], skills: [], accounts: [], actions: [], info: {} });

  /** The words of the page `props` open, once the list is read and `drive` has done with it. */
  async function page(props, drive = () => {}) {
    list.answer = Promise.resolve({ plugins: Array.from({ length: 8 }, (_, index) => app(index + 1)), skills: [], managesHome: true });
    const { text } = await modal(props, async (setup) => {
      await listRead(setup);
      drive(setup);
    });
    return text;
  }

  it("heads the apps its search finds Apps", async () => {
    const words = await page({}, (setup) => { setup.query = "App"; });
    expect(words).toContain(" Apps App 1 ");
    expect(words).not.toContain("Plugins");
  });

  it("offers Show all 8 apps on Your apps and skills", async () => {
    const words = await page({ startPage: "manage" });
    expect(words).toContain("Show all 8 apps");
    expect(words).not.toContain("plugins");
  });
});
