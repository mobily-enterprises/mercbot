import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { buttonNamed } from "./ssrRendered.js";

// Where an app's sign-in starts (/account/connect, D-31, D-110): when it can't start, the page says why, with Close, and
// never stands blank; every way it can't start keeps the way back to where the sign-in began in Mercbot, which Close
// takes in a tab the sign-in took, and in the sign-in's own window Close closes it, or says to close the tab when the
// browser won't. On a hub, a sign-in a copy lent (`?lent=`, D-97) begins here and goes on to the provider. The plugin
// routes are stand-ins: the copy has Gmail, with or without an account, or its list can't be read; the hub's lent
// sign-in answers the provider's address, or fails. It starts at once only for the sign-in this browser just asked for
// (`asked`, signInReturn.js takeSignInAsked); any other link, or a lent sign-in, waits on the person's Continue.
const route = reactive({ query: {} });
const server = vi.hoisted(() => ({
  plugins: [], listError: null, left: [], listed: 0, wayBack: "", inThisTab: true, replaced: [], lent: [], lentError: null, asked: true, askedFor: [], connected: []
}));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: (to) => server.replaced.push(to) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/documentNavigation", () => ({ leaveApp: (url, options) => server.left.push([url, options]) }));
vi.mock("../../src/components/mercbot/MercbotPluginLogo.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ setCurrentHome: () => {} }));
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({
  rememberSignInStart: () => {},
  signInInThisTab: () => server.inThisTab,
  takeWayBack: () => server.wayBack,
  takeSignInAsked: (signIn) => {
    server.askedFor.push(signIn);
    return server.asked;
  }
}));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    list: async () => {
      server.listed += 1;
      if (server.listError) throw server.listError;
      return { plugins: server.plugins };
    },
    connect: async (account) => {
      server.connected.push(account);
      return { url: `https://accounts.example/consent?account=${account}` };
    },
    beginLentSignIn: async (state) => {
      server.lent.push(state);
      if (server.lentError) throw server.lentError;
      return { url: `https://accounts.example/consent?lent=${state}`, app: "Gmail" };
    }
  }
}));
const { default: ConnectPage } = await import("../../src/pages/account/connect.vue");

afterEach(() => {
  vi.useRealTimers();
  Object.assign(server, { plugins: [], listError: null, left: [], listed: 0, wayBack: "", inThisTab: true, replaced: [], lent: [], lentError: null, asked: true, askedFor: [], connected: [] });
  route.query = {};
});

// What the page's start leaves for it to show: the apps read, why it can't start, the way back, the lent app's name and
// whether the browser kept the window open.
const SHOWN = ["plugins", "problem", "wayBack", "lentApp", "closeRefused", "waiting", "waitingAccount"];

/** The page at `query`, the sign-in having kept `kept` as its way back, once its start (onMounted) is done: its state. */
async function started(query, kept = "") {
  route.query = query;
  server.wayBack = kept;
  const page = bareMount(ConnectPage);
  await nextTurn();
  page.unmount();
  return page.setup;
}

/**
 * The page as the person sees it in `state`: its words, its HTML, the Close it draws (the click a press runs, or null)
 * and its own state, which a press changes.
 */
async function drawn(state) {
  const page = await renderedWithPresses(ConnectPage, {}, {
    drive: (shownPage) => {
      for (const key of SHOWN) shownPage[key] = state[key];
    },
    vuetify: false
  });
  const pills = page.drawn.filter((each) => each.name === "MercbotPill");
  const pill = (words) => pills.find((each) => each.words === words)?.given.onClick || null;
  return { text: page.text, html: page.html, close: pills[0]?.given.onClick || null, press: pill, setup: page.setup };
}

/** The page at `query` once started, as the person sees it. */
const shown = async (query, kept) => drawn(await started(query, kept));

describe("the page an app's sign-in starts on", () => {
  it("goes to the provider for the app's account that isn't connected, in the page's place", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [{ id: "7", status: "connected" }, { id: "8", status: "signed_out" }] }];
    const { text } = await shown({ plugin: "gmail", home: "you" });
    expect([text, server.left]).toEqual([
      "Signing in to Gmail Taking you to Gmail to approve the link…",
      [["https://accounts.example/consent?account=8", { replace: true }]]
    ]);
  });

  it("says an app this copy doesn't have can't be signed in to, with Close, instead of a blank page", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [] }];
    const { text, html } = await shown({ plugin: "dropbox", home: "you" }, "/w/you?from=2");
    expect([text, buttonNamed(html, "Close")?.type]).toEqual([
      "Signing in That app isn't one this copy of Mercbot connects. Close this and choose it again in Connect accounts. Close",
      "button"
    ]);
  });

  it("says a link with no home in it is incomplete, never the server's own words, with Close, and asks for nothing", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [{ id: "8", status: "signed_out" }] }];
    const { text } = await shown({ plugin: "gmail" }, "/w/you?from=1");
    expect([text, server.listed]).toEqual(["Signing in This sign-in link isn't complete. Close this and start again from Connect accounts. Close", 0]);
  });

  it("says an app with no account needs one added in Connect accounts first, with Close", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [] }];
    const { text } = await shown({ plugin: "gmail", home: "you" }, "/w/you?from=3");
    expect(text).toBe("Signing in to Gmail Add an account of Gmail in Connect accounts first, then sign in from there. Close");
  });

  it("says signing in didn't start in Mercbot's words when the connection dropped, and keeps a refusal's own, with Close", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [{ id: "8", status: "signed_out" }] }];
    const said = [];
    for (const error of [
      Object.assign(new Error("Network request failed."), { status: 0 }),
      Object.assign(new Error("Only the home's owners and admins can connect apps."), { status: 403 })
    ]) {
      server.listError = error;
      said.push((await shown({ plugin: "gmail", home: "you" }, "/w/you?from=4")).text);
    }
    expect(said).toEqual([
      "Signing in Signing in from Connect accounts didn't start. Couldn't reach Mercbot. Check your connection and try again. Close",
      "Signing in Only the home's owners and admins can connect apps. Close"
    ]);
  });

  it("says it's getting the sign-in ready while it reads, rather than standing blank", async () => {
    route.query = { plugin: "gmail", home: "you" };
    const html = await renderToString(createSSRApp({ render: () => h(ConnectPage) }));
    const words = html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
    expect([words, /role="status"/u.test(html)]).toEqual(["Signing in Getting the sign-in ready…", true]);
  });
});

describe("a link to the page this browser didn't ask for", () => {
  // Another member of a shared home sends a link to their own account: nothing starts until the person presses
  // Continue on a page naming the account and the home.
  it("starts nothing, and asks to Continue on a page naming the app's account and the home", async () => {
    server.asked = false;
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [{ id: "8", status: "signed_out", name: "Shared inbox", label: "" }] }];
    const { text } = await shown({ plugin: "gmail", home: "team", account: "8" });
    expect([text, server.connected, server.left, server.askedFor]).toEqual([
      "Signing in to Gmail Connect Gmail account Shared inbox in the home “team”? Continue only if you started this sign-in yourself. Cancel Continue",
      [],
      [],
      [{ plugin: "gmail", home: "team", account: "8" }]
    ]);
  });

  it("goes to the provider for that account once the person presses Continue", async () => {
    server.asked = false;
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [{ id: "8", status: "signed_out" }] }];
    const waiting = await shown({ plugin: "gmail", home: "team", account: "8" });
    await waiting.press("Continue")();
    await nextTurn();
    expect([server.connected, server.left]).toEqual([["8"], [["https://accounts.example/consent?account=8", { replace: true }]]]);
  });

  it("goes back to where the sign-in began on Cancel, starting nothing", async () => {
    server.asked = false;
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [{ id: "8", status: "signed_out" }] }];
    await (await shown({ plugin: "gmail", home: "team", account: "8" }, "/w/team?from=5")).press("Cancel")();
    expect([server.replaced, server.connected]).toEqual([["/w/team?from=5"], []]);
  });
});

describe("Close, in the tab the sign-in took", () => {
  // Each way the sign-in can't start keeps the way back to where it began.
  it("goes back to where the sign-in began, for each way it can't start", async () => {
    const went = [];
    for (const [plugins, query, kept] of [
      [[{ id: "gmail", name: "Gmail", accounts: [] }], { plugin: "dropbox", home: "you" }, "/w/you?from=2"],
      [[{ id: "gmail", name: "Gmail", accounts: [] }], { plugin: "gmail" }, "/w/you?from=1"],
      [[{ id: "gmail", name: "Gmail", accounts: [] }], { plugin: "gmail", home: "you" }, "/w/you?from=3"]
    ]) {
      server.plugins = plugins;
      server.replaced = [];
      await (await shown(query, kept)).close();
      went.push(server.replaced);
    }
    expect(went).toEqual([["/w/you?from=2"], ["/w/you?from=1"], ["/w/you?from=3"]]);
  });

  it("goes back to where the sign-in began when the connection dropped", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [{ id: "8", status: "signed_out" }] }];
    server.listError = Object.assign(new Error("Network request failed."), { status: 0 });
    await (await shown({ plugin: "gmail", home: "you" }, "/w/you?from=4")).close();
    expect(server.replaced).toEqual(["/w/you?from=4"]);
  });

  it("goes to Mercbot's start when the sign-in kept no way back", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [] }];
    await (await shown({ plugin: "gmail", home: "you" }, "")).close();
    expect(server.replaced).toEqual(["/"]);
  });
});

describe("Close, in the sign-in's own window", () => {
  /** The page refusing an app with no account in its own window, Close pressed, the clock moved `ms` on: as it shows then. */
  async function closedAfter(ms) {
    let closed = 0;
    vi.stubGlobal("window", { close: () => { closed += 1; } });
    server.inThisTab = false;
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [] }];
    const before = await shown({ plugin: "gmail", home: "you" }, "/w/you?from=3");
    vi.useFakeTimers();
    before.close();
    await vi.advanceTimersByTimeAsync(ms);
    return { ...(await drawn(before.setup)), closed };
  }

  it("closes the window, going nowhere in Mercbot", async () => {
    const { closed } = await closedAfter(0);
    expect([closed, server.replaced]).toEqual([1, []]);
  });

  it("keeps Close for the moment the browser takes to close the window", async () => {
    const { text } = await closedAfter(299);
    expect(text).toBe("Signing in to Gmail Add an account of Gmail in Connect accounts first, then sign in from there. Close");
  });

  it("says You can close this tab now in place of Close when the browser keeps the window open", async () => {
    const { text, html } = await closedAfter(300);
    expect([text, buttonNamed(html, "Close")]).toEqual([
      "Signing in to Gmail Add an account of Gmail in Connect accounts first, then sign in from there. You can close this tab now.",
      null
    ]);
  });
});

describe("a sign-in a copy lent to its hub", () => {
  /** The lent sign-in's page once the person pressed Continue, as it then shows. */
  async function continued(query) {
    const waiting = await shown(query);
    await waiting.press("Continue")();
    await nextTurn();
    return drawn(waiting.setup);
  }

  it("begins nothing until the person presses Continue, on a page saying a linked copy asks for it", async () => {
    const { text } = await shown({ lent: "lent-1" });
    expect([text, server.lent, server.left]).toEqual([
      "Signing in A copy of Mercbot linked to your account asks to sign you in to an app. Continue only if you started this from your own copy. Continue",
      [],
      []
    ]);
  });

  it("begins on the hub on Continue and goes on to the provider in the page's place, saying which app it signs in to", async () => {
    const { text } = await continued({ lent: "lent-1" });
    expect([text, server.lent, server.left, server.listed]).toEqual([
      "Signing in to Gmail Taking you there to approve the link…",
      ["lent-1"],
      [["https://accounts.example/consent?lent=lent-1", { replace: true }]],
      0
    ]);
  });

  it("says signing in didn't start, and to start again from the copy, when the connection dropped", async () => {
    server.lentError = Object.assign(new Error("Network request failed."), { status: 0 });
    const { text } = await continued({ lent: "lent-1" });
    expect([text, server.left]).toEqual(["Signing in Signing in didn't start. Close this tab and start again from your copy of Mercbot. Couldn't reach Mercbot. Check your connection and try again.", []]);
  });

  it("says the hub's own words when it refuses", async () => {
    server.lentError = Object.assign(new Error("That sign-in has expired. Start again from your copy of Mercbot."), { status: 410 });
    expect((await continued({ lent: "lent-1" })).text).toBe("Signing in That sign-in has expired. Start again from your copy of Mercbot.");
  });
});
