import { describe, expect, it, vi } from "vitest";
import { buttonNamed, wordsIn } from "./ssrRendered.js";
import { rendered } from "./ssrRendered.js";

// Your accounts as cards (amazing mode, D-322; G-9): the home's accounts as app badges, those waiting for the person to
// sign in again saying so and counted at the head; each badge opens that account's own card, which offers what Connect
// accounts' line offers the person by role; "+ Connect another" lists the apps one can connect, each opening a
// one-account card with the Add account step, and an app connected with API credentials has its form in the card. The
// apps' routes are stand-ins; the card renders as the dialog frame's dialog, in place.
const server = vi.hoisted(() => ({ listed: null, added: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: { list: async () => server.listed, addAccount: async () => server.added },
  openSignIn: () => {}
}));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "member" })) }) };
});
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false, listenForSignIns: () => () => {} }));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/mercbot/MercbotCredentialsForm.vue", async () => {
  const { h } = await import("vue");
  return { default: { name: "MercbotCredentialsForm", props: ["account"], render() { return h("form", { "data-testid": "credentials-form" }, `Credentials for ${this.account.id}`); } } };
});
const { accountBadges, accountCardOffers, connectChoices, signInAgainCount } = await import("../../src/components/mercbot/accountsCards.js");
const { default: MercbotAccountsCards } = await import("../../src/components/mercbot/MercbotAccountsCards.vue");

const WHERE = { homeName: "Rossi family" };
const app = (id, fields = {}) => ({
  id, name: id[0].toUpperCase() + id.slice(1), description: `${id} things`, category: "Productivity", badge: "b", installed: false,
  oauth: { provider: "google" }, credentials: null, skills: [], actions: [], accounts: [], ...fields
});
const GMAIL = app("gmail", {
  installed: true,
  accounts: [
    { id: "1", status: "connected", name: "Shop", label: "shop@example.com", addedByYou: true, canChange: true },
    { id: "2", status: "needs-auth", label: "pat@example.com", addedByYou: true, canChange: true },
    { id: "3", status: "needs-auth", label: "kim@example.com", addedBy: "Kim", canChange: false }
  ]
});
const DRIVE = app("drive", { installed: true });
const SOON = app("notion", { installed: true, soon: true });
const NOTES = app("notes", { installed: true, oauth: null });
const IMAP = app("imap", { oauth: null, credentials: { what: "mail server password", fields: [] } });
const SEDNA = app("sedna", { oauth: null, credentials: { home: true, fields: [] } });
const TODO = app("todo");
const PLUGINS = [GMAIL, DRIVE, SOON, NOTES, IMAP, SEDNA, TODO];

describe("Your accounts' badges", () => {
  it("are one per account of each added app, saying how it stands, and one for an added app with no account yet", () => {
    expect(accountBadges(PLUGINS, WHERE).map((badge) => `${badge.title}: ${badge.state} ${badge.words}`)).toEqual([
      "Shop · shop@example.com: connected Connected",
      "pat@example.com: again Sign in again",
      "kim@example.com: waiting Needs sign-in",
      "Drive: none No account yet"
    ]);
  });

  it("count only the accounts waiting for the person looking to sign in again", () => {
    expect(signInAgainCount(accountBadges(PLUGINS, WHERE))).toBe(1);
  });

  it("ask for signing in again an account that wants more access", () => {
    const more = app("outlook", { installed: true, accounts: [{ id: "9", status: "more-access", label: "a@example.com", addedByYou: true, canChange: true }] });
    expect(accountBadges([more], WHERE).map((badge) => badge.words)).toEqual(["Sign in again"]);
  });
});

describe("what an account's card offers", () => {
  it("offers the person who added it Rename, Remove, Sign in again and the Only I switch", () => {
    const { line, ...offers } = accountCardOffers(GMAIL.accounts[1], GMAIL, WHERE);
    expect([offers, line.status]).toEqual([{ rename: true, remove: true, signIn: "Sign in again", changeCredentials: "", ownSwitch: true }, "Needs sign-in"]);
  });

  it("offers someone who may not change it nothing to do with it", () => {
    const { line: _line, ...offers } = accountCardOffers(GMAIL.accounts[2], GMAIL, WHERE);
    expect(offers).toEqual({ rename: false, remove: false, signIn: "", changeCredentials: "", ownSwitch: false });
  });

  it("offers Change credentials on a connected credentials app, Change link on a feed's", () => {
    const account = { id: "4", status: "connected", label: "me", addedByYou: true, canChange: true };
    const feed = { ...IMAP, credentials: { fields: [{ kind: "link" }] } };
    expect([accountCardOffers(account, IMAP, WHERE), accountCardOffers(account, feed, WHERE)].map(({ signIn, changeCredentials }) => [signIn, changeCredentials]))
      .toEqual([["", "Change credentials"], ["", "Change link"]]);
  });
});

describe("Connect another's apps", () => {
  it("are the ready apps people connect, less the home's credentials apps for someone who doesn't manage the home", () => {
    expect(connectChoices(PLUGINS, { managesHome: false }).map((plugin) => plugin.id)).toEqual(["gmail", "drive", "imap", "todo"]);
    expect(connectChoices(PLUGINS, { managesHome: true }).map((plugin) => plugin.id)).toEqual(["gmail", "drive", "imap", "sedna", "todo"]);
  });

  it("are narrowed by a search", () => {
    expect(connectChoices(PLUGINS, { managesHome: false, query: "to" }).map((plugin) => plugin.id)).toEqual(["todo"]);
  });
});

/** The card, its list read, after `drive` did what the person would. */
async function card(drive = () => {}, plugins = PLUGINS) {
  server.listed = { plugins, skills: [], managesHome: false };
  return rendered(MercbotAccountsCards, { open: true }, async (setup) => {
    await vi.waitFor(() => expect(setup.loaded).toBe(true));
    await drive(setup);
  }, { quiet: true });
}

describe("the Your accounts card", () => {
  it("shows the accounts as badges, with how many are connected and Sign in again (n)", async () => {
    const { html } = await card();
    expect(wordsIn(html, /data-testid="account-badge"/u)).toEqual([
      "Shop · shop@example.com Connected", "pat@example.com Sign in again", "kim@example.com Needs sign-in", "Drive No account yet"
    ]);
    expect([buttonNamed(html, "Sign in again (1)") !== null, html.includes("1 connected"), buttonNamed(html, "+ Connect another") !== null])
      .toEqual([true, true, true]);
  });

  it("opens an account's own card with what the person may do", async () => {
    const { html, text } = await card((setup) => setup.openFirstAgain());
    expect([text.includes("Back to Your accounts"), wordsIn(html, /data-testid="account-card"/u)[0].includes("Needs sign-in")]).toEqual([true, true]);
    expect(["Remove", "Sign in again"].map((words) => buttonNamed(html, words) !== null)).toEqual([true, true]);
    expect(html.includes('aria-label="Rename pat@example.com"')).toBe(true);
  });

  it("opens someone else's account's card with nothing to do with it", async () => {
    const { html } = await card((setup) => setup.openBadge(setup.badges.find((badge) => badge.account?.id === "3")));
    expect([buttonNamed(html, "Remove"), buttonNamed(html, "Sign in again"), html.includes("Rename kim@example.com")]).toEqual([null, null, false]);
  });

  it("lists the apps to connect as badges under + Connect another", async () => {
    const { html } = await card((setup) => { setup.choosing = true; });
    expect(wordsIn(html, /data-testid="connect-badge"/u)).toEqual(["Gmail", "Drive", "Imap", "Todo"]);
  });

  it("lists the apps to connect at once while the home has no account, so an app is the next tap (J8)", async () => {
    const { html } = await card(() => {}, [app("gmail"), TODO]);
    expect([wordsIn(html, /data-testid="connect-badge"/u), buttonNamed(html, "+ Connect another")]).toEqual([["Gmail", "Todo"], null]);
  });

  it("opens an app's one-account card with its Add account step", async () => {
    const { html } = await card((setup) => setup.openCard(TODO));
    expect([wordsIn(html, /data-testid="connect-card"/u)[0].includes("Sign in with Google"), html.includes('aria-label="Add account"')]).toEqual([true, true]);
  });

  it("holds a credentials app's form in the card once its account is added", async () => {
    server.added = { plugins: PLUGINS.map((plugin) => (plugin.id === "imap" ? { ...IMAP, installed: true, accounts: [{ id: "12", status: "needs-auth", addedByYou: true, canChange: true }] } : plugin)), accountId: "12" };
    const { html } = await card(async (setup) => {
      setup.openCard(IMAP);
      await setup.addAccount(IMAP, { label: "" });
    });
    expect(wordsIn(html, /data-testid="account-card"/u)[0]).toContain("Credentials for 12");
  });
});
