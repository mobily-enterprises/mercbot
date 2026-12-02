import { describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";

// Where an app's sign-in starts (/account/connect, D-31): when it can't start, the page says why, with Close, and
// never stands blank. The plugin routes are stand-ins: the copy has Gmail only, or its list can't be read.
const route = reactive({ query: {} });
const server = vi.hoisted(() => ({ plugins: [], listFails: false, left: [], listed: 0 }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/documentNavigation", () => ({ leaveApp: (url) => server.left.push(url) }));
vi.mock("../../src/components/mercbot/MercbotPluginLogo.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ setCurrentHome: () => {} }));
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ rememberSignInStart: () => {}, signInInThisTab: () => false, takeWayBack: () => "/w/you" }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    list: async () => {
      server.listed += 1;
      if (server.listFails) throw new Error("");
      return { plugins: server.plugins };
    },
    connect: async (account) => ({ url: `https://accounts.example/consent?account=${account}` })
  }
}));
const { default: ConnectPage } = await import("../../src/pages/account/connect.vue");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the page an app's sign-in starts on", () => {
  it("goes to the provider for the app's account that isn't connected", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [{ id: "7", status: "connected" }, { id: "8", status: "signed_out" }] }];
    route.query = { plugin: "gmail", home: "you" };
    const page = bareMount(ConnectPage);
    await settle();
    expect(server.left).toEqual(["https://accounts.example/consent?account=8"]);
    expect(page.setup.problem).toBe("");
    page.unmount();
  });

  it("says an app this copy doesn't have can't be signed in to, with the way back, instead of a blank page", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [] }];
    route.query = { plugin: "dropbox", home: "you" };
    const page = bareMount(ConnectPage);
    await settle();
    expect(page.setup.problem).toBe("That app isn't one this copy of Mercbot connects. Close this and choose it again in Connect apps.");
    expect(page.setup.wayBack).toBe("/w/you");
    page.unmount();
  });

  it("says a link with no home in it is incomplete, never the server's own words, and asks for nothing", async () => {
    server.plugins = [{ id: "gmail", name: "Gmail", accounts: [{ id: "8", status: "signed_out" }] }];
    server.listed = 0;
    route.query = { plugin: "gmail" };
    const page = bareMount(ConnectPage);
    await settle();
    expect(page.setup.problem).toBe("This sign-in link isn't complete. Close this and start again from Connect apps.");
    expect(server.listed).toBe(0);
    page.unmount();
  });
});
