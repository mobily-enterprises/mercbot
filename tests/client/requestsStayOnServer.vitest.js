import { afterEach, describe, expect, it, vi } from "vitest";
import { setClientAppConfig } from "@jskit-ai/kernel/client";
import { configureAppCredentials } from "@jskit-ai/http-runtime/client";

// Mercbot's requests (httpClient.js) go to Mercbot's own server and nowhere else. Inside a phone app every request
// carries the person's sign-in token (JSKIT's http-runtime adds it to whatever address it's given), so an address that
// isn't the server's is refused before anything is sent: a whole address, one starting "//", or one a browser reads as
// another host's ("/\host", or "/" and a tab before "/host"). The token never reaches another host. The server's own
// paths and addresses still go (phoneAppRequests.vitest.js). The network is a stand-in noting each address and its
// Authorization; the token is a stand-in.
const { httpClient } = await import("../../src/components/mercbot/httpClient.js");

const SERVER = "https://mercbot.example.com";
const TOKEN = "Bearer stand-in-token";

function inPhoneApp() {
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  setClientAppConfig({ mobile: { enabled: true, apiBaseUrl: SERVER } });
  configureAppCredentials({ active: true, serverOrigin: SERVER, authorization: async () => TOKEN, refresh: async () => false, save: async () => {}, signOut: async () => {} });
}

function network() {
  const asked = [];
  vi.stubGlobal("fetch", async (url, init = {}) => {
    asked.push([String(url), new Headers(init.headers).get("authorization")]);
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  });
  return asked;
}

/** What a request to `address` answered: "sent", or the error it was refused with. */
const tried = (address) => httpClient.request(address).then(() => "sent", (error) => `${error.name}: ${error.message}`);

afterEach(() => {
  setClientAppConfig({});
  configureAppCredentials({ active: false, authorization: async () => "", refresh: async () => false, save: async () => {}, signOut: async () => {} });
});

describe("a request inside a phone app", () => {
  it("never sends the token to another host's whole address", async () => {
    inPhoneApp();
    const asked = network();
    expect(await tried("https://elsewhere.example/collect")).toBe(
      'TypeError: serverUrl() takes a server path starting with "/", not "https://elsewhere.example/collect".'
    );
    expect(asked).toEqual([]);
  });

  it("never sends the token to a host named by a path starting with two slashes", async () => {
    inPhoneApp();
    const asked = network();
    expect(await tried("//elsewhere.example/collect")).toBe(
      'TypeError: serverUrl() takes a server path starting with "/", not "//elsewhere.example/collect".'
    );
    expect(asked).toEqual([]);
  });

  it("never sends the token to a host named by a path starting with a slash and a backslash", async () => {
    inPhoneApp();
    const asked = network();
    expect(await tried("/\\elsewhere.example/collect")).toBe(
      'TypeError: serverUrl() takes a server path starting with "/", not "/\\\\elsewhere.example/collect".'
    );
    expect(asked).toEqual([]);
  });

  it("never sends the token to a host named by a path whose second slash follows a tab", async () => {
    inPhoneApp();
    const asked = network();
    expect(await tried("/\t/elsewhere.example/collect")).toBe(
      'TypeError: serverUrl() takes a server path starting with "/", not "/\\t/elsewhere.example/collect".'
    );
    expect(asked).toEqual([]);
  });

  it("sends the token to the server's own whole address", async () => {
    inPhoneApp();
    const asked = network();
    expect(await tried(`${SERVER}/api/w/rossi/vault`)).toBe("sent");
    expect(asked).toEqual([[`${SERVER}/api/w/rossi/vault`, TOKEN]]);
  });
});

describe("a request on the web", () => {
  it("is never sent to another host's whole address", async () => {
    const asked = network();
    expect(await tried("https://elsewhere.example/collect")).toBe(
      'TypeError: serverUrl() takes a server path starting with "/", not "https://elsewhere.example/collect".'
    );
    expect(asked).toEqual([]);
  });

  it("is never sent to a host named by a path starting with a slash and a backslash", async () => {
    const asked = network();
    expect(await tried("/\\elsewhere.example/collect")).toBe(
      'TypeError: serverUrl() takes a server path starting with "/", not "/\\\\elsewhere.example/collect".'
    );
    expect(asked).toEqual([]);
  });
});
