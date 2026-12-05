import { afterEach, describe, expect, it, vi } from "vitest";
import { setClientAppConfig } from "@jskit-ai/kernel/client";
import { rendered } from "./ssrRendered.js";

// Inside a phone app the screens load from the app itself, so each of the server's paths goes to the server's address
// (config.mobile.apiBaseUrl, http-web's serverUrl): Mercbot's requests (httpClient.js) and an app's logo
// (MercbotPluginLogo.vue). On the web they stay the page's own paths. A screen's own requests and drawn addresses are
// phoneAppServer.vitest.js's. The network is a stand-in noting each address.
const { httpClient } = await import("../../src/components/mercbot/httpClient.js");
const { default: MercbotPluginLogo } = await import("../../src/components/mercbot/MercbotPluginLogo.vue");

const SERVER = "https://mercbot.example.com";

/** A phone app whose server is SERVER, or the web. */
function inPhoneApp() {
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  setClientAppConfig({ mobile: { enabled: true, apiBaseUrl: SERVER } });
}

/** The network, noting each address asked. */
function network() {
  const asked = [];
  vi.stubGlobal("fetch", async (url) => {
    asked.push(String(url));
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  });
  return asked;
}

const logoOf = async () => /<img[^>]*src="([^"]*)"/u.exec((await rendered(MercbotPluginLogo, { plugin: { id: "github", name: "GitHub", logo: true }, size: 40 })).html)?.[1];

afterEach(() => {
  setClientAppConfig({});
  vi.unstubAllGlobals();
});

describe("the server's paths inside a phone app", () => {
  it("send Mercbot's requests to the server's address", async () => {
    inPhoneApp();
    const asked = network();
    await httpClient.request("/api/w/rossi/vault");
    expect(asked).toEqual([`${SERVER}/api/w/rossi/vault`]);
  });

  it("show an app's logo from the server's address", async () => {
    inPhoneApp();
    expect(await logoOf()).toBe(`${SERVER}/api/plugins/github/logo.svg`);
  });
});

describe("the server's paths on the web", () => {
  it("send Mercbot's requests to the page's own path", async () => {
    const asked = network();
    await httpClient.request("/api/w/rossi/vault");
    expect(asked).toEqual(["/api/w/rossi/vault"]);
  });

  it("show an app's logo from the page's own path", async () => {
    expect(await logoOf()).toBe("/api/plugins/github/logo.svg");
  });
});
