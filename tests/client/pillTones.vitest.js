import { computed } from "vue";
import { describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";
import { rendered, textOf } from "./ssrRendered.js";

// Every filled button is the pill (docs/ui-style.md, section 6): one `<button>` with `.mb-set-pill`, in its tone (none,
// `--dark` for the main action, `--danger` for a destructive one), with its own extra classes, its type, and
// `disabled` or `aria-disabled` as its state says. Here each filled button of Connect apps, Settings' Website, Computer
// and the Vault's New item, a home's name, a set of bots, a hand-over card, a bot's Archive and Resume and a chat's
// computer, in each of their states, exactly as the page draws it. The reads are stand-ins; dialogs render in place.
const plugins = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: new Proxy({ list: () => plugins.answer }, { get: (api, name) => api[name] || (async () => ({})) }),
  openSignIn: () => {}
}));
const website = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/mercbot/websitesApi.js", () => ({ websitesApi: { get: async () => website.answer } }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: async () => { throw new Error("down"); } } }));
vi.mock("../../src/components/mercbot/botsApi.js", async (original) => {
  const real = await original();
  return { ...real, botsApi: { ...real.botsApi, team: async () => { throw new Error("down"); } } };
});
vi.mock("../../src/components/mercbot/computerApi.js", () => ({
  computerKey: (chatId) => String(chatId ?? ""),
  screenshotUrl: () => "",
  useComputerStream: () => ({ state: { value: "asleep" } })
}));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({
  ...(await original()),
  useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })), rename: async () => ({}) })
}));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ push: async () => {}, replace: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const none = vi.hoisted(() => ({ __esModule: true, default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotSettingsVault.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);

const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");
const { default: MercbotSettingsWebsite } = await import("../../src/components/mercbot/MercbotSettingsWebsite.vue");
const { default: MercbotSettingsComputer } = await import("../../src/components/mercbot/MercbotSettingsComputer.vue");
const { default: MercbotSettingsDialog } = await import("../../src/components/mercbot/MercbotSettingsDialog.vue");
const { default: MercbotHomeName } = await import("../../src/components/mercbot/MercbotHomeName.vue");
const { default: MercbotTeamScreen } = await import("../../src/components/mercbot/MercbotTeamScreen.vue");
const { default: MercbotHandoverCard } = await import("../../src/components/mercbot/MercbotHandoverCard.vue");
const { default: MercbotBotArchive } = await import("../../src/components/mercbot/MercbotBotArchive.vue");
const { default: MercbotArchivedBotBanner } = await import("../../src/components/mercbot/MercbotArchivedBotBanner.vue");
const { default: MercbotChatComputer } = await import("../../src/components/mercbot/MercbotChatComputer.vue");

/**
 * Each pill on the page, in order: its attributes sorted by name, its classes sorted (their order draws nothing), and
 * its words, each icon in it as "◆".
 */
function pills(html) {
  return [...html.matchAll(/<button\b([^>]*\bmb-set-pill\b[^>]*)>([\s\S]*?)<\/button>/gu)].map(([, opening, inside]) => {
    const attributes = [...opening.matchAll(/\s([\w:@.-]+)(?:="([^"]*)")?/gu)]
      .map(([, name, value]) => {
        if (name === "class") return `class="${value.split(/\s+/u).filter(Boolean).sort().join(" ")}"`;
        // A menu's own id, which Vuetify numbers, and its opener's, which MercbotMenu.vue numbers and names the menu by.
        if (name === "aria-controls" || name === "aria-owns") return `${name}="(menu)"`;
        if (name === "id" && value.startsWith("mb-menu-")) return 'id="(opener)"';
        return value === undefined ? name : `${name}="${value}"`;
      })
      .sort();
    return `${attributes.join(" ")} | ${textOf(inside.replace(/<i\b[^>]*\bv-icon\b[^>]*>/gu, " ◆ "))}`;
  });
}

describe("Connect accounts' pills", () => {
  const NOTION = { id: "notion", name: "Notion", category: "Productivity", badge: "b", installed: false, skills: [], accounts: [], actions: [], info: {} };
  const SOON = { ...NOTION, id: "linear", name: "Linear", soon: true, wanted: false };
  const GMAIL = {
    ...NOTION, id: "gmail", name: "Gmail", category: "Email", installed: true, canRemove: true, oauth: { provider: "Google" },
    accounts: [{ id: "a1", status: "needs-auth", label: "", canChange: true }]
  };
  const STRIPE = {
    ...NOTION, id: "stripe", name: "Stripe", category: "Finance", installed: true, canRemove: true, credentials: { button: "Enter keys" },
    accounts: [{ id: "a2", status: "connected", label: "Shop", canChange: true }]
  };
  const SKILL = { id: "s1", name: "Invoices", description: "Chase them", instructions: "Be kind" };

  /** Connect apps opened with `props`, once its list has come, after `drive`. */
  async function modal(props, drive = () => {}) {
    plugins.answer = Promise.resolve({ plugins: [NOTION, SOON, GMAIL, STRIPE], skills: [SKILL], managesHome: true, pasteSignIn: true });
    const { html } = await rendered(MercbotAppsModal, { modelValue: true, ...props }, async (setup) => {
      await nextTurn();
      expect(setup.loaded).toBe(true);
      await drive(setup);
    });
    return pills(html);
  }

  it("draws each app's Add, Added and Ask for it on the catalogue, and no Bot templates pill (Add bots offers them)", async () => {
    const add = 'class="mb-app-row__action mb-set-pill" title type="button" | Add';
    const ask = 'class="mb-app-row__action mb-app-row__action--soon mb-set-pill" title="Coming soon: Ask for it tells Mercbot\'s team this home wants it" type="button" | Ask for it';
    const added = 'class="mb-app-row__action mb-app-row__action--added mb-set-pill" disabled title type="button" | ◆ Added';
    // Recommended for you (Notion, Linear, Gmail, Stripe), then the catalogue's categories that hold one: Productivity
    // (Notion, Linear) and Finance (Stripe); Email isn't one of them.
    expect(await modal({})).toEqual([
      add, ask, added, added,
      add, ask, added
    ]);
  });

  it("draws an app's Share and its Ask for it, Asked for, Add to this home or Remove from this home", async () => {
    expect(await modal({ appId: "linear" })).toEqual([
      'class="mb-detail__pill mb-set-pill" type="button" | ◆ Share',
      'class="mb-detail__pill mb-set-pill mb-set-pill--dark" type="button" | Ask for it'
    ]);
    expect((await modal({ appId: "linear" }, (setup) => { setup.plugins = setup.plugins.map((entry) => (entry.id === "linear" ? { ...entry, wanted: true } : entry)); }))[1])
      .toBe('class="mb-detail__pill mb-set-pill" disabled type="button" | Asked for');
    expect((await modal({ appId: "notion" }))[1]).toBe('class="mb-detail__pill mb-set-pill mb-set-pill--dark" type="button" | Add to this home');
    expect((await modal({ appId: "gmail" }))[1]).toBe('class="mb-detail__pill mb-set-pill" type="button" | Remove from this home');
  });

  it("draws an app's Keep and Remove, an account's sign-in, Change credentials and Finish", async () => {
    expect(await modal({ appId: "gmail" }, (setup) => { setup.confirmingUninstall = true; })).toEqual([
      'class="mb-detail__pill mb-set-pill" type="button" | ◆ Share',
      'class="mb-detail__pill mb-set-pill" type="button" | Remove from this home',
      'class="mb-set-pill" type="button" | Keep',
      'class="mb-set-pill mb-set-pill--danger" type="button" | Remove',
      'class="mb-set-pill" type="button" | Sign in',
      'class="mb-set-pill" disabled type="submit" | Finish'
    ]);
    expect((await modal({ appId: "gmail" }, (setup) => { setup.removingAccount = "a1"; })).slice(2)).toEqual([
      'class="mb-set-pill" type="button" | Keep',
      'class="mb-set-pill mb-set-pill--danger" type="button" | Remove',
      'class="mb-set-pill" disabled type="submit" | Finish'
    ]);
    expect((await modal({ appId: "stripe" })).slice(2)).toEqual(['class="mb-set-pill" type="button" | Change credentials']);
  });

  it("draws Change link for an app whose credentials are a link alone, as a calendar feed's are", async () => {
    const linkOnly = (setup) => {
      setup.plugins = setup.plugins.map((entry) => (entry.id === "stripe" ? { ...entry, credentials: { fields: [{ id: "link", label: "Calendar link", kind: "link" }] } } : entry));
    };
    expect((await modal({ appId: "stripe" }, linkOnly)).slice(2)).toEqual(['class="mb-set-pill" type="button" | Change link']);
  });

  it("draws a private skill's Publish, Delete skill and Save", async () => {
    expect(await modal({ skillId: "s1" })).toEqual([
      'aria-controls="(menu)" aria-expanded="false" aria-haspopup="menu" aria-owns="(menu)" class="mb-detail__pill mb-set-pill" id="(opener)" type="button" | Publish ◆',
      'class="mb-detail__pill mb-set-pill mb-set-pill--danger" type="button" | Delete skill',
      'class="mb-detail__pill mb-set-pill mb-set-pill--dark" disabled type="button" | Save'
    ]);
  });
});

describe("Settings' pills", () => {
  it("draws the Website's Remove website and Save, and both while it's saved", async () => {
    website.answer = { canManage: true, canUseFolder: true, website: { kind: "folder", baseUrl: "https://example.com/", folder: "/srv/www", hasPages: false } };
    const read = (setup) => setup.read();
    expect(pills((await rendered(MercbotSettingsWebsite, {}, read)).html)).toEqual([
      'class="mb-set-pill" type="button" | Remove website',
      'class="mb-set-pill mb-set-pill--dark" type="button" | Save'
    ]);
    expect(pills((await rendered(MercbotSettingsWebsite, {}, async (setup) => { await read(setup); setup.saving = true; })).html)).toEqual([
      'class="mb-set-pill" disabled type="button" | Remove website',
      'aria-disabled="true" class="mb-set-pill mb-set-pill--dark" type="button" | Checking…'
    ]);
  });

  it("draws Computer's Reset in the danger tone", async () => {
    expect(pills((await rendered(MercbotSettingsComputer)).html)).toEqual(['class="mb-set-pill mb-set-pill--danger" type="button" | Reset']);
  });

  it("never offers the Vault's New item to someone who doesn't change the Vault (D-263)", async () => {
    const { html } = await rendered(MercbotSettingsDialog, { modelValue: true, section: "vault" });
    expect(pills(html)).toEqual([]);
  });

  it("draws the Vault's New item as the main action", async () => {
    const { html } = await rendered(MercbotSettingsDialog, { modelValue: true, section: "vault", manages: true });
    expect(pills(html)).toEqual(['aria-controls="(menu)" aria-expanded="false" aria-haspopup="menu" aria-owns="(menu)" class="mb-set-pill mb-set-pill--dark" id="(opener)" type="button" | New item ◆']);
  });

  it("draws a home's new name's Save, and it disabled while the name can't be kept", async () => {
    const home = { slug: "rossi", name: "Rossi" };
    expect(pills((await rendered(MercbotHomeName, { home, manages: true }, (setup) => { setup.draft = "Rossi family"; })).html))
      .toEqual(['class="mb-set-pill mb-set-pill--dark" type="submit" | Save']);
    expect(pills((await rendered(MercbotHomeName, { home, manages: true }, (setup) => { setup.draft = " "; })).html))
      .toEqual(['class="mb-set-pill mb-set-pill--dark" disabled type="submit" | Save']);
  });
});

describe("the pills of a set of bots, a hand-over, a bot's archive and a chat's computer", () => {
  it("draws Try again where the sets or a set didn't load, beside Back", async () => {
    expect(pills((await rendered(MercbotTeamScreen, {}, (setup) => setup.loadTeams())).html)).toEqual([
      'class="mb-set-pill" type="button" | Try again',
      'class="mb-set-pill" type="button" | Back'
    ]);
    expect(pills((await rendered(MercbotTeamScreen, { team: "home" }, (setup) => setup.loadTeam("home"))).html)).toEqual([
      'class="mb-set-pill" type="button" | Try again',
      'class="mb-set-pill" type="button" | Back',
      'class="mb-set-pill mb-set-pill--dark" disabled type="button" | Add 0 bots'
    ]);
  });

  it("draws a hand-over's Skip and I'm done for the person it asked, and Take over as the main action", async () => {
    const message = { id: "5", kind: "handover", body: { status: "pending", task: "Pay the bill", for: { id: "2", name: "Ben" } } };
    expect(pills((await rendered(MercbotHandoverCard, { chatId: "9", message, me: "2" })).html)).toEqual([
      'class="mb-set-pill" type="button" | Skip',
      'class="mb-set-pill" type="button" | I\'m done',
      'class="mb-set-pill mb-set-pill--dark" type="button" | Take over'
    ]);
    expect(pills((await rendered(MercbotHandoverCard, { chatId: "9", message, me: "1" })).html)).toEqual([
      'class="mb-set-pill mb-set-pill--dark" type="button" | Take over'
    ]);
  });

  it("draws a bot's Archive and Resume, and its banner's Resume", async () => {
    const bot = { id: "4", name: "Ledger", color: "#1E86FC", shape: "cloud", isMain: false, madeBy: "1", canArchive: true, archivedAt: null };
    const gone = { ...bot, archivedAt: "2026-11-20T10:00:00.000Z", archivedByName: "Kim" };
    expect(pills((await rendered(MercbotBotArchive, { bot })).html)).toEqual(['class="mb-set-pill" type="button" | ◆ Archive Ledger']);
    expect(pills((await rendered(MercbotBotArchive, { bot: gone })).html)).toEqual(['class="mb-set-pill" type="button" | ◆ Resume Ledger']);
    expect(pills((await rendered(MercbotArchivedBotBanner, { bot: gone })).html))
      .toEqual(['aria-label="Resume Ledger" class="mb-archived-bot__unarchive mb-set-pill" type="button" | ◆ Resume']);
  });

  it("draws a chat's computer's Watch, Watch small, Try again, Turn off, Take over and Hand back, dark for whoever has it", async () => {
    const chat = { id: "9", kind: "public", title: "Kitchen", people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ben Rossi" }], bots: [], leaderBotId: null };
    const status = (control) => ({ state: "awake", signIns: [], control });
    expect(pills((await rendered(MercbotChatComputer, { chat, me: "2", failed: true })).html)).toEqual([
      'class="mb-set-pill" type="button" | ◆ Watch',
      'class="mb-set-pill" type="button" | Watch small',
      'class="mb-set-pill" type="button" | ◆ Try again',
      'class="mb-set-pill mb-set-pill--dark" disabled type="button" | Take over'
    ]);
    expect(pills((await rendered(MercbotChatComputer, { chat, me: "2", status: status({ userId: "2", name: "Ben Rossi" }) })).html)).toEqual([
      'class="mb-set-pill" type="button" | ◆ Watch',
      'class="mb-set-pill" type="button" | Watch small',
      'class="mb-set-pill" type="button" | Turn off',
      'class="mb-set-pill mb-set-pill--dark" type="button" | Hand back'
    ]);
    expect(pills((await rendered(MercbotChatComputer, { chat, me: "2", status: status({ userId: "1", name: "Anna Rossi" }) })).html)).toEqual([
      'class="mb-set-pill" type="button" | ◆ Watch',
      'class="mb-set-pill" type="button" | Watch small',
      'class="mb-set-pill" disabled type="button" | Turn off',
      'class="mb-set-pill mb-set-pill--dark" type="button" | Take over',
      'class="mb-set-pill" type="button" | Hand back'
    ]);
  });
});
