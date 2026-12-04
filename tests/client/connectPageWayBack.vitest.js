import { describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Where an app's sign-in starts (/account/connect, D-31, D-110): every way it can't start says why, and keeps the way
// back to where the sign-in began in Mercbot, which Close takes in a tab the sign-in took. The plugin routes are
// stand-ins: the copy has Gmail, with or without an account, or its list can't be read.
const route = reactive({ query: {} });
const server = vi.hoisted(() => ({ plugins: [], listError: null, wayBack: "" }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/documentNavigation", () => ({ leaveApp: () => {} }));
vi.mock("../../src/components/mercbot/MercbotPluginLogo.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ setCurrentHome: () => {} }));
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ rememberSignInStart: () => {}, signInInThisTab: () => true, takeWayBack: () => server.wayBack }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    list: async () => {
      if (server.listError) throw server.listError;
      return { plugins: server.plugins };
    },
    connect: async (account) => ({ url: `https://accounts.example/consent?account=${account}` })
  }
}));
const { default: ConnectPage } = await import("../../src/pages/account/connect.vue");


/** What the page says, and the way back it keeps, for `query`, with the way back the sign-in kept (`kept`). */
async function refusal(query, kept) {
  route.query = query;
  server.wayBack = kept;
  const page = bareMount(ConnectPage);
  await nextTurn();
  const said = [page.setup.problem, page.setup.wayBack];
  page.unmount();
  return said;
}

describe("the page an app's sign-in starts on, when it can't start", () => {
  it("keeps the way back for a link with no home, an app this copy doesn't have, an app with no account, and a failure", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [] }];
    const said = [
      await refusal({ plugin: "gmail" }, "/w/you?from=1"),
      await refusal({ plugin: "dropbox", home: "you" }, "/w/you?from=2"),
      await refusal({ plugin: "gmail", home: "you" }, "/w/you?from=3")
    ];
    server.listError = Object.assign(new Error("Network request failed."), { status: 0 });
    said.push(await refusal({ plugin: "gmail", home: "you" }, "/w/you?from=4"));
    server.listError = null;
    expect(said).toEqual([
      ["This sign-in link isn't complete. Close this and start again from Connect apps.", "/w/you?from=1"],
      ["That app isn't one this copy of Mercbot connects. Close this and choose it again in Connect apps.", "/w/you?from=2"],
      ["Add an account of Gmail in Connect apps first, then sign in from there.", "/w/you?from=3"],
      ["Signing in didn't start. Try again from Connect apps.", "/w/you?from=4"]
    ]);
  });

  it("goes back to Mercbot's start when the sign-in kept no way back", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [] }];
    expect(await refusal({ plugin: "gmail", home: "you" }, "")).toEqual(["Add an account of Gmail in Connect apps first, then sign in from there.", "/"]);
  });
});
