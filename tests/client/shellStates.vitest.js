import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promiseSteps } from "./settle.js";
import { bareMount } from "./bareMount.js";

// The shell (MercbotShell.vue) mounted whole, its children stood in. A request the server refused, reported by the
// shell (reportFailure): the person reads the server's own sentence, whatever the refusal (a missing permission, a
// conflict, a limit, bad input), and the caller's words only when the server said nothing a person can read (the
// transport's own wording, a hidden failure, no answer). And the shell as it opens, while the home's people and bots
// are on their way (useTeam): the sidebar and the chat panel are told so, never shown empty. Every request waits
// unless a test answers it (world.answer).
const world = vi.hoisted(() => ({ reports: [], panel: null, answer: () => new Promise(() => {}) }));
vi.mock("@jskit-ai/http-runtime/client", async (original) => ({
  ...(await original()),
  createHttpClient: () => ({ request: (url) => world.answer(String(url)) })
}));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: (entry) => world.reports.push(entry) }) }));
vi.mock("@jskit-ai/shell-web/client/placement", async () => {
  const { ref } = await import("vue");
  return { useWebPlacementContext: () => ({ context: ref({ user: { id: 7, displayName: "Ada Rossi" } }) }) };
});
vi.mock("@jskit-ai/auth-web/client", () => ({ useAuthStore: () => ({ username: "ada" }) }));
vi.mock("vue-router", () => ({
  useRoute: () => world.route,
  useRouter: () => ({ replace: async () => {}, push: async () => {} })
}));
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("../../src/components/mercbot/useChatEvents.js", () => ({ useChatEvents: () => ({ computerNews: { value: null } }) }));
vi.mock("../../src/components/mercbot/useShellKeys.js", () => ({
  useShellKeys: () => ({ positionHints: { value: false }, switchHighlightId: { value: "" } })
}));
vi.mock("../../src/components/mercbot/useShellTheme.js", () => ({ useShellTheme: () => ({ themePreference: { value: "system" }, setTheme: () => {} }) }));
vi.mock("../../src/components/mercbot/useDrafts.js", async () => {
  const { ref } = await import("vue");
  return { useDrafts: () => ({ drafts: ref({}), currentDraft: ref("") }) };
});
vi.mock("../../src/components/mercbot/builderBot.js", () => ({ loadBuilderBot: async () => {} }));
const { stub } = vi.hoisted(() => ({ stub: () => ({ default: { render: () => null } }) }));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({
  default: { props: ["chat", "loading", "hasChats"], setup(props, { attrs }) { world.panel = props; world.panelAttrs = attrs; return () => null; } }
}));
vi.mock("../../src/components/mercbot/MercbotDetailsPanel.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAppDock.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAppSwitcher.vue", stub);
vi.mock("../../src/components/mercbot/MercbotDrawer.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAppsModal.vue", stub);
vi.mock("../../src/components/mercbot/MercbotLiveView.vue", stub);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", stub);
vi.mock("../../src/components/apps/MercbotViewViewer.vue", stub);
vi.mock("../../src/components/mercbot/MercbotConnectExplainer.vue", stub);
vi.mock("../../src/components/mercbot/MercbotNewBotDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotNewChat.vue", stub);
vi.mock("../../src/components/mercbot/MercbotInviteDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotSearchPalette.vue", stub);
vi.mock("../../src/components/mercbot/MercbotShortcutsDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAboutDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAppDevice.vue", stub);
vi.mock("../../src/components/mercbot/MercbotInstallSection.vue", stub);
vi.mock("../../src/components/mercbot/MercbotSettingsDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotSidebar.vue", stub);
vi.mock("../../src/components/mercbot/MercbotIconButton.vue", stub);
const { workRefusals } = await import("../../src/components/mercbot/accountApi.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { default: MercbotShell } = await import("../../src/components/mercbot/MercbotShell.vue");

/** An error as JSKIT's HTTP client throws it for a refused request (http-runtime buildHttpError). */
const refused = (status, message, code = null) => Object.assign(new Error(message), { status, code, params: {} });
const fallback = "That chat didn't open. Try again.";
let shell;
/** The shell rendered whole once, as the server draws it, with `initialChats`: its HTML. */
const renderedShell = (initialChats) => renderToString(createSSRApp({ render: () => h(MercbotShell, { initialChats }) }));

beforeEach(() => {
  world.reports = [];
  world.answer = () => new Promise(() => {});
  world.route = reactive({ params: { workspaceSlug: "rossi" }, query: {} });
  const memory = new Map();
  world.listeners = new Map();
  vi.stubGlobal("window", {
    localStorage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, String(value)) },
    addEventListener: (name, listener) => world.listeners.set(name, listener),
    removeEventListener: (name, listener) => world.listeners.get(name) === listener && world.listeners.delete(name)
  });
  world.navigator = { onLine: true };
  vi.stubGlobal("navigator", world.navigator);
  setCurrentHome("rossi");
});
afterEach(() => {
  shell?.unmount();
  shell = null;
});

/** What the person reads when the shell reports `cause` with the caller's `words` (its fallback unless given). */
function said(cause, words = fallback) {
  shell ||= bareMount(MercbotShell, { initialChats: [] });
  world.reports = [];
  shell.setup.reportFailure(words, cause);
  expect(world.reports).toHaveLength(1);
  expect(world.reports[0]).toMatchObject({ intent: "action-feedback", severity: "error", cause });
  return world.reports[0].message;
}

describe("a refused request, reported by the shell", () => {
  it("says the server's own sentence for a missing permission (403)", () => {
    expect(said(refused(403, "Only the home's managers can archive a bot.", "bots_manage_only"))).toBe("Only the home's managers can archive a bot.");
  });

  it("says the server's own sentence for something that isn't there (404)", () => {
    expect(said(refused(404, "That bot isn't in this home any more.", "bots_bot_not_found"))).toBe("That bot isn't in this home any more.");
  });

  it("says the server's own sentence for a conflict (409)", () => {
    expect(said(refused(409, "That name is taken. Choose another.", "bots_name_taken"))).toBe("That name is taken. Choose another.");
  });

  it("says the server's own sentence for bad input (400 and 422)", () => {
    expect(said(refused(400, "A section's name can't be empty.", "bots_section_name"))).toBe("A section's name can't be empty.");
    expect(said(refused(422, "A routine needs a time.", "bots_routine_time"))).toBe("A routine needs a time.");
  });

  it("says the server's own sentence for a limit (429)", () => {
    expect(said(refused(429, "Too many requests. Wait a minute and try again.", "rate_limited"))).toBe("Too many requests. Wait a minute and try again.");
  });

  it("says the server's sentence for work the copy refused (402), counted for the parts that show why", () => {
    const before = workRefusals.value;
    expect(said(refused(402, "This home's plan has no hours left this month.", "plan_hours"))).toBe("This home's plan has no hours left this month.");
    expect(workRefusals.value).toBe(before + 1);
  });

  it("says the server's sentence for an archived bot (D-108)", () => {
    expect(said(refused(409, "Ada is archived. Unarchive her to write to her.", "bots_bot_archived"))).toBe("Ada is archived. Unarchive her to write to her.");
  });

  it("keeps the caller's words, and why it failed, when the server said nothing a person can read", () => {
    expect(said(refused(404, "Request failed with status 404."))).toBe("That chat didn't open. Something went wrong on Mercbot's side. Try again.");
    expect(said(refused(500, "Internal server error."))).toBe("That chat didn't open. Something went wrong on Mercbot's side. Try again.");
    expect(said(Object.assign(new TypeError("Failed to fetch"), { status: 0 }))).toBe("That chat didn't open. Couldn't reach Mercbot. Check your connection and try again.");
    expect(said(new Error("Write permission denied."))).toBe(fallback);
    expect(said(undefined)).toBe(fallback);
  });

  // A failure on the server's side (5xx) is never a refusal the person can act on unless Mercbot named it with a code
  // of its own (computer_none_free: "No computer can start right now. Try again in a minute."); a proxy's or a
  // crashed service's words aren't the person's.
  it("keeps the caller's words, and whose side it was, for a server failure (5xx) whose words Mercbot didn't name", () => {
    expect(said(refused(502, "Bad gateway"))).toBe("That chat didn't open. Something went wrong on Mercbot's side. Try again.");
    expect(said(refused(503, "upstream connect error or disconnect/reset before headers"))).toBe("That chat didn't open. Something went wrong on Mercbot's side. Try again.");
  });

  // A part that put its words through the rule itself (useChatActions, useNewChat, useLiveView) hands the shell what
  // the person reads: the shell says it once, never its why twice.
  it("says words a part already put through the rule as they are", () => {
    const lost = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    const failed = Object.assign(new Error("Internal server error."), { status: 500, details: { ref: "A7K2" } });
    expect([
      said(lost, "The room didn't start. Couldn't reach Mercbot. Check your connection and try again."),
      said(failed, "The room didn't start. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2."),
      said(failed)
    ]).toEqual([
      "The room didn't start. Couldn't reach Mercbot. Check your connection and try again.",
      "The room didn't start. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2.",
      "That chat didn't open. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2."
    ]);
  });

  it("says the server's sentence for a server failure (5xx) Mercbot named with a code", () => {
    expect(said(refused(503, "No computer can start right now. Try again in a minute.", "computer_none_free"))).toBe("No computer can start right now. Try again in a minute.");
  });
});

// The chat panel's own failures: one it put in its own words (Add from files' places that didn't list) is said in
// them; a file that didn't go up says the server's refusal, else that it didn't upload; a copy Add from files made
// that was refused says the server's refusal, else that it couldn't be copied.
describe("a failure the chat panel reports", () => {
  // The panel's handler as the shell's template gives it (a rendered shell; the panel stood in).
  const reported = async (...args) => {
    await renderedShell([]);
    world.reports = [];
    world.panelAttrs.onFailure(...args);
    return world.reports.map((report) => report.message);
  };

  it("says the panel's own sentence when it gave one", async () => {
    expect(await reported(new Error("Your places couldn't be listed. Try again."), "Your places couldn't be listed. Try again.")).toEqual(["Your places couldn't be listed. Try again."]);
  });

  it("says the server's refusal for a file, else that it didn't upload", async () => {
    expect(await reported(refused(413, "That file is bigger than 100 MB.", "files_too_big"))).toEqual(["That file is bigger than 100 MB."]);
    expect(await reported(Object.assign(new TypeError("Failed to fetch"), { status: 0 }))).toEqual(["That file didn't upload. Couldn't reach Mercbot. Check your connection and try again."]);
  });

  it("says the server's refusal for a copy, else the panel's words for it", async () => {
    expect(await reported(refused(403, "You can't copy from that place.", "files_forbidden"), "That couldn't be copied.")).toEqual(["You can't copy from that place."]);
    expect(await reported(refused(500, "Internal server error."), "That couldn't be copied.")).toEqual(["That couldn't be copied. Something went wrong on Mercbot's side. Try again."]);
  });
});

// Ada's chat with Chef, the home's main bot: a direct chat, listed in the sidebar under Bots by Chef's entry alone.
const WITH_CHEF = {
  id: "70", kind: "private", title: null, everyone: false, directBotId: "7", directPerson: null, archivedAt: null,
  lastActivityAt: "2026-12-01T10:00:00.000Z", people: [{ userId: "7", name: "Ada Rossi" }],
  bots: [{ chatBotId: "1", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null }],
  place: { readUpTo: null, unread: false, pinPosition: null, sectionId: null, hidden: false, muted: false }, latest: null
};
const CHEF = { id: "7", name: "Chef", color: "#E65100", shape: "cloud", isMain: true, archivedAt: null, createdAt: "2026-11-01T10:00:00.000Z" };
/** The home's lists as the server answers them; `bots` a function, so a test can fail it. */
function answering({ bots = async () => ({ bots: [CHEF] }) } = {}) {
  world.answer = async (url) => {
    if (url.endsWith("/api/w/rossi/bots")) return bots();
    if (url.startsWith("/api/w/rossi/members?")) return { data: { attributes: { members: [{ userId: 7, displayName: "Ada Rossi", roleSid: "owner" }] } } };
    return new Promise(() => {});
  };
}

describe("the shell as it opens, while the home's people and bots load", () => {
  it("tells the sidebar and the chat panel they're loading, then opens the person's chat with their bot once they answer", async () => {
    let release;
    const bots = new Promise((resolve) => { release = resolve; });
    answering({ bots: () => bots });
    // The chat panel as the shell's template gives it its props, before anything answers.
    await renderedShell([WITH_CHEF]);
    expect([world.panel.loading, world.panel.chat, world.panel.hasChats]).toEqual([true, null, true]);
    shell = bareMount(MercbotShell, { initialChats: [WITH_CHEF] });
    expect([shell.setup.sidebarModel.members, shell.setup.membersLoading, shell.setup.currentChat]).toEqual(["loading", true, null]);
    release({ bots: [CHEF] });
    await promiseSteps();
    expect(shell.setup.currentChat?.id).toBe("70");
    expect([shell.setup.sidebarModel.members, shell.setup.membersLoading]).toEqual(["ready", false]);
  });

  it("on a failed read says so in the sidebar, opens the person's first chat, and reads them again on Try again", async () => {
    answering({ bots: async () => { throw Object.assign(new Error("Internal server error."), { status: 500 }); } });
    shell = bareMount(MercbotShell, { initialChats: [WITH_CHEF] });
    await promiseSteps();
    expect(shell.setup.sidebarModel.members).toBe("failed");
    expect([shell.setup.membersLoading, shell.setup.currentChat?.id]).toEqual([false, "70"]);
    expect(world.reports.map((report) => report.message)).toEqual(["Your home's people and bots didn't load. Something went wrong on Mercbot's side. Try again."]);
    answering();
    await shell.setup.sidebarCommand({ name: "loadTeam", args: {} });
    expect([shell.setup.sidebarModel.members, shell.setup.sidebarModel.bots.shown.map((entry) => entry.bot.name), shell.setup.currentChat?.id]).toEqual(["ready", ["Chef"], "70"]);
  });
});

// A person with chats but none open (all of them closed, or their first one not yet chosen) is told no chat is open,
// never "No chats yet" (MercbotChatPanel's start, hasChats).
describe("the chat panel told whether the person has chats", () => {
  it("is told the person has none when they have no chats", async () => {
    answering();
    await renderedShell([]);
    expect(world.panel.hasChats).toBe(false);
  });

  it("is told the person has chats when they have some, though none is open", async () => {
    answering();
    await renderedShell([WITH_CHEF]);
    expect([world.panel.chat, world.panel.hasChats]).toEqual([null, true]);
  });
});

// Offline (the browser's online and offline events): the shell says so in a small notice of its own, in the person's
// words, as a status, and takes it away when the connection is back; nothing else changes.
describe("the shell while the browser is offline", () => {
  const NOTICE = /<div class="mb-shell__offline" role="status">You're offline\. Mercbot reconnects by itself when you're back\.<\/div>/u;
  const html = async () => (await renderedShell([])).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+/gu, "");

  it("says the person is offline when the page opens offline, and nothing while online", async () => {
    expect(await html()).not.toMatch(/mb-shell__offline/u);
    world.navigator.onLine = false;
    expect(await html()).toMatch(NOTICE);
  });

  it("shows the notice when the connection drops and takes it away when it's back", () => {
    shell = bareMount(MercbotShell, { initialChats: [] });
    expect(shell.setup.offline).toBe(false);
    world.navigator.onLine = false;
    world.listeners.get("offline")();
    expect(shell.setup.offline).toBe(true);
    world.navigator.onLine = true;
    world.listeners.get("online")();
    expect(shell.setup.offline).toBe(false);
    shell.unmount();
    shell = null;
    expect([world.listeners.has("online"), world.listeners.has("offline")]).toEqual([false, false]);
  });
});

// Archived chats are read when their section opens (useArchivedChats); a read that fails is told once, in the
// person's words, never a TypeError from a missing collaborator.
describe("the shell's archived chats", () => {
  it("says the archived chats didn't load when their read fails", async () => {
    world.answer = async (url) => {
      if (url.includes("archived=only")) throw Object.assign(new Error("Internal server error."), { status: 500 });
      return new Promise(() => {});
    };
    shell = bareMount(MercbotShell, { initialChats: [] });
    world.reports = [];
    await shell.setup.archived.load();
    expect(world.reports.map((report) => report.message)).toEqual([
      "Your archived chats didn't load. Open Archived chats again to try again. Something went wrong on Mercbot's side. Try again."
    ]);
  });
});
