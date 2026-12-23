import { beforeEach, describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { buttonNamed, textOf, wordsIn } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";

// Connect apps' app page and Your apps and skills, past loading: the confirmation for credentials saved with the kind of
// key the person picked (D-290); a Tools switch, shown at once, sent, and put back when it's refused; Share's link; an
// app connected with the home's API credentials, seen by a member who doesn't manage the home (D-93); an account's
// GitHub App line (D-128); when the paste sign-in form shows; and each added app's status. The apps' routes are
// stand-ins (`listed` is what reading the list answers, `calls` each call made, `setAction` what a switch answers); the
// credentials form is a stand-in its page hands what the person saved.
const server = vi.hoisted(() => ({ listed: null, calls: [], setAction: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    list: async () => {
      server.calls.push(["list"]);
      return server.listed;
    },
    install: async (id) => {
      server.calls.push(["install", id]);
      return { plugins: server.listed.plugins };
    },
    setAction: (pluginId, actionId, enabled) => {
      server.calls.push(["setAction", pluginId, actionId, enabled]);
      return server.setAction();
    }
  },
  openSignIn: () => {}
}));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "member" })) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
// The modal's dialog renders its content in place, as it does once it's open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/mercbot/MercbotCredentialsForm.vue", () => ({ default: { name: "MercbotCredentialsForm", render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAppPeople.vue", () => ({ default: { name: "MercbotAppPeople", render: () => null } }));

const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");

const INFO = { capabilities: "Read and send email", developer: "Google", website: "" };
const GMAIL = {
  id: "gmail", name: "Gmail", category: "Email", badge: "b", installed: true, oauth: { provider: "google" }, credentials: null, skills: [], info: INFO,
  accounts: [{ id: "7", status: "connected", label: "pat@example.com", canChange: true }],
  actions: [{ id: "send", name: "Send email", enabled: true }, { id: "read", name: "Read email", enabled: false }]
};
const OPENAI = {
  id: "openai", name: "OpenAI", category: "AI", badge: "b", installed: true, credentials: { fields: [] }, skills: [], actions: [], info: INFO,
  accounts: [{ id: "5", status: "needs-auth", label: "", canChange: true }]
};
const BASECAMP = {
  id: "basecamp", name: "Basecamp", category: "Productivity", badge: "b", installed: false, credentials: { home: true, fields: [] }, skills: [], actions: [],
  info: INFO, accounts: []
};

beforeEach(() => Object.assign(server, { listed: { plugins: [GMAIL], skills: [], managesHome: true }, calls: [], setAction: null }));

/** Connect apps open with `props`, once its list is read (and the app `appId` names is open) and `drive` has done its part. */
const modal = (props, drive = () => {}) => {
  const failures = [];
  return renderedWithPresses(MercbotAppsModal, { modelValue: true, onFailure: (error) => failures.push(error), ...props }, {
    drive: async (setup) => {
      await promiseSteps();
      expect(setup.loaded).toBe(true);
      if (props.appId) {
        await promiseSteps();
        expect(setup.current?.id).toBe(props.appId);
      }
      await drive(setup);
    }
  }).then((shown) => ({ ...shown, failures }));
};

describe("credentials saved with the kind of key the person picked (D-290)", () => {
  /** The confirmation once the credentials form says it saved the account with `keyKind`. */
  async function savedAs(keyKind) {
    server.listed = { plugins: [OPENAI], skills: [], managesHome: true };
    const shown = await modal({ appId: "openai" }, (setup) => setup.signIn(setup.current, setup.current.accounts[0]));
    pressOf(shown.drawn, "MercbotCredentialsForm", undefined, "onSaved")({
      credentials: { app: "OpenAI", label: "Work key" },
      plugins: [{ ...OPENAI, accounts: [{ id: "5", status: "connected", label: "Work key", keyKind }] }]
    });
    return [shown.setup.toast, shown.setup.enteringCredentials];
  }

  it("says the home's key acts as each person, by their sign-in address", async () => {
    expect(await savedAs("home")).toEqual(["OpenAI is connected with the home's key: it acts as each person, by their sign-in address.", ""]);
  });

  it("says the person's own key is connected as its label, for them and their bots", async () => {
    expect(await savedAs("own")).toEqual(["OpenAI is connected as Work key, for you and your bots.", ""]);
  });
});

describe("a Tools switch on an app's page", () => {
  /** Gmail's page with its tools open, Send email's switch turned off: what it showed before the server answered. */
  async function switched(answer) {
    let release = null;
    server.setAction = () => new Promise((resolve, reject) => { release = () => answer(resolve, reject); });
    const shown = await modal({ appId: "gmail" }, (setup) => { setup.toolsOpen = true; });
    server.calls = [];
    const turning = shown.drawn.find((each) => each.name === "MercbotSwitch" && each.props.label === "Send email").given["onUpdate:modelValue"](false);
    const before = shown.setup.current.actions.map((action) => action.enabled);
    release();
    await turning;
    await promiseSteps();
    return { shown, before };
  }

  it("shows the switch off at once, and sends it", async () => {
    const { before } = await switched((resolve) => resolve({ plugins: [GMAIL] }));
    expect([before, server.calls]).toEqual([[false, false], [["setAction", "gmail", "send", false]]]);
  });

  it("takes the list as the server answers it", async () => {
    const answered = { ...GMAIL, actions: [{ id: "send", name: "Send email", enabled: false }, { id: "read", name: "Read email", enabled: true }] };
    const { shown } = await switched((resolve) => resolve({ plugins: [answered] }));
    expect(shown.setup.current.actions.map((action) => action.enabled)).toEqual([false, true]);
  });

  it("tells the shell a switch that was refused, reads the list again and shows the switch back on", async () => {
    const refused = Object.assign(new Error("Only an owner or admin of the home switches its tools."), { status: 403 });
    const { shown, before } = await switched((_resolve, reject) => reject(refused));
    expect([before, shown.failures, server.calls, shown.setup.current.actions.map((action) => action.enabled)])
      .toEqual([[false, false], [refused], [["setAction", "gmail", "send", false], ["list"]], [true, false]]);
  });
});

describe("Share on an app's page", () => {
  async function shared(app, writeText) {
    server.listed = { plugins: [app], skills: [], managesHome: true };
    const copied = [];
    const shown = await modal({ appId: app.id });
    vi.stubGlobal("navigator", { clipboard: { writeText: writeText ?? (async (text) => { copied.push(text); }) } });
    vi.stubGlobal("window", { location: { origin: "https://rossi.example" } });
    await pressOf(shown.drawn, "MercbotPill", "Share")();
    return { copied, toast: shown.setup.toast, failures: shown.failures };
  }

  it("copies the link that opens the app's page, and says so", async () => {
    expect(await shared(GMAIL)).toEqual({ copied: ["https://rossi.example/?connect=gmail"], toast: "Link to Gmail copied.", failures: [] });
  });

  it("writes the app's id into the link as an address part", async () => {
    expect((await shared({ ...GMAIL, id: "mail&calendar", name: "Mail & Calendar" })).copied).toEqual(["https://rossi.example/?connect=mail%26calendar"]);
  });

  it("tells the shell a clipboard that refused, and says nothing was copied", async () => {
    const refused = new DOMException("Write permission denied.", "NotAllowedError");
    expect(await shared(GMAIL, async () => { throw refused; })).toEqual({ copied: [], toast: "", failures: [refused] });
  });
});

describe("an app connected with the home's API credentials, for a member who doesn't manage the home (D-93)", () => {
  /** Add pressed on Basecamp in the catalogue, by someone who manages the home or not: its calls and the page it shows. */
  async function added(managesHome) {
    server.listed = { plugins: [BASECAMP], skills: [], managesHome };
    const shown = await modal({}, async (setup) => {
      server.calls = [];
      await setup.install(setup.plugins[0]);
    });
    return { calls: server.calls, page: shown.setup.page, html: shown.html };
  }

  it("opens the app's page on Add, adding nothing", async () => {
    const { calls, page } = await added(false);
    expect([calls, page]).toEqual([[], "detail"]);
  });

  it("says an owner or admin connects it, with no Add to this home and no Add account", async () => {
    const { html } = await added(false);
    expect(textOf(html)).toContain("An owner or admin of Rossi family connects Basecamp with its API credentials, for everyone in the home.");
    expect([buttonNamed(html, "Add to this home"), buttonNamed(html, "+ Add account")]).toEqual([null, null]);
  });

  it("adds it for an owner or admin", async () => {
    const { calls, html } = await added(true);
    expect([calls, textOf(html).includes("An owner or admin of Rossi family connects Basecamp")]).toEqual([[["install", "basecamp"]], false]);
  });
});

describe("an account's GitHub App line (D-128)", () => {
  const github = (reaches) => ({
    ...GMAIL, id: "github", name: "GitHub", oauth: { provider: "github" }, actions: [],
    accounts: [{ id: "3", status: "connected", label: "anna", canChange: true, github: { reaches, chooseUrl: "https://github.com/apps/mercbot/installations/new" } }]
  });
  /** The account's GitHub App line: its words, and its link's words and address. */
  async function line(reaches) {
    server.listed = { plugins: [github(reaches)], skills: [], managesHome: true };
    const { html } = await modal({ appId: "github" });
    const link = /<a href="([^"]*)" target="_blank" rel="noopener">([^<]*)<\/a>/u.exec(html.slice(html.indexOf("Mercbot's GitHub App")));
    return { words: wordsIn(html, /class="mb-detail__home"/u).find((words) => words.startsWith("Mercbot's GitHub App")), link: link && [link[2], link[1]] };
  }

  it("says where Mercbot's GitHub App is installed, with Choose repositories", async () => {
    expect(await line([{ account: "a" }, { account: "b" }])).toEqual({
      words: "Mercbot's GitHub App is on a, b. Choose repositories",
      link: ["Choose repositories", "https://github.com/apps/mercbot/installations/new"]
    });
  });

  it("says Mercbot's GitHub App isn't installed yet, with Install on GitHub", async () => {
    expect(await line([])).toEqual({
      words: "Mercbot's GitHub App isn't installed on GitHub yet. Install on GitHub",
      link: ["Install on GitHub", "https://github.com/apps/mercbot/installations/new"]
    });
  });
});

describe("the paste sign-in form on an app's page", () => {
  const NEEDS = { ...GMAIL, accounts: [{ id: "7", status: "needs-auth", label: "pat@example.com", canChange: true }] };
  /** The form on `app`'s page, with paste sign-in `pasteSignIn`: its HTML, or null when it isn't there. */
  async function form(app, { pasteSignIn = true, drive } = {}) {
    server.listed = { plugins: [app], skills: [], managesHome: true, pasteSignIn };
    const { html } = await modal({ appId: app.id }, drive);
    return /<form class="mb-detail__paste"[\s\S]*?<\/form>/u.exec(html)?.[0] ?? null;
  }

  it("shows for an app people sign in to with an account not connected, saying what to paste", async () => {
    expect(wordsIn(await form(NEEDS), /<label/u)).toEqual(["Signing in didn't come back here? Paste the whole address the sign-in tab ended on."]);
  });

  it("isn't there once every account is connected", async () => {
    expect(await form(GMAIL)).toBe(null);
  });

  it("isn't there for an app connected with API credentials", async () => {
    expect(await form(OPENAI)).toBe(null);
  });

  it("isn't there for an app that's coming", async () => {
    expect(await form({ ...NEEDS, soon: true, installed: false })).toBe(null);
  });

  it("isn't there where the copy has no paste sign-in", async () => {
    expect(await form(NEEDS, { pasteSignIn: false })).toBe(null);
  });

  it("can't be finished until an address is pasted", async () => {
    const empty = await form(NEEDS);
    const pasted = await form(NEEDS, { drive: (setup) => { setup.pastedAddress = "http://localhost/api/connections/callback?code=1"; } });
    expect(["disabled" in buttonNamed(empty, "Finish"), "disabled" in buttonNamed(pasted, "Finish")]).toEqual([true, false]);
  });

  it("says Finishing… while it finishes", async () => {
    const finishing = await form(NEEDS, { drive: (setup) => { setup.pastedAddress = "x"; setup.finishing = true; } });
    expect([buttonNamed(finishing, "Finishing…") !== null, buttonNamed(finishing, "Finish")]).toEqual([true, null]);
  });

  it("says why it couldn't finish", async () => {
    const problem = await form(NEEDS, { drive: (setup) => { setup.pasteProblem = "That isn't the address the sign-in ended on."; } });
    expect(wordsIn(problem, /role="alert"/u)).toEqual(["That isn't the address the sign-in ended on."]);
  });
});

describe("each added app's status on Your accounts and skills", () => {
  it("says Connected, No account yet for an app people sign in to with no account, or Needs sign-in", async () => {
    server.listed = {
      plugins: [GMAIL, { ...GMAIL, id: "drive", name: "Google Drive", accounts: [] }, { ...GMAIL, id: "calendar", name: "Google Calendar", accounts: [{ id: "8", status: "needs-auth", label: "", canChange: true }] }],
      skills: [],
      managesHome: true
    };
    const { html } = await modal({ startPage: "manage" });
    const rows = [...html.matchAll(/<span class="mb-app-row__name">([^<]*)<\/span>[\s\S]*?<span class="mb-detail__(?:connected|needs-auth)">([^<]*)<\/span>/gu)].map(([, name, status]) => [name, status]);
    expect(rows).toEqual([["Gmail", "Connected"], ["Google Drive", "No account yet"], ["Google Calendar", "Needs sign-in"]]);
  });
});
