import { describe, expect, it, vi } from "vitest";
import { rule, stylesOf } from "./componentStyles.js";

// The layer parts (Calendars, D-246; Address books, D-249) as the page wires them: the Apps client's addresses their
// asks, and Check for updates', post to; an Address books part's ask refused, said by the frame while the part gets
// nothing; and their loading rows, each the height of the row that replaces it, so the card keeps its height as it
// fills. Mercbot's HTTP client and the home the page is in are stand-ins noting each request.
const sent = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: { request: async (path, options = {}) => (sent.push([options.method || "GET", path, options.body]), {}) }
}));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({
  homePath: (path) => `/api/w/casa${path}`,
  requestInHome: (client, path, options) => client.request(`/api/w/casa${path}`, options)
}));
const { appsApi } = await import("../../src/components/apps/appsApi.js");
const { createScreenRuntime } = await import("../../src/components/apps/appRuntime.js");

describe("the Apps client's layer asks", () => {
  it("posts a Calendars part's ask to its app's calendars, an Address books part's to its address-books, and Check for updates to template-check", async () => {
    sent.length = 0;
    const ask = { screen: "calendars", path: "content/1", op: "available", input: {} };
    await appsApi.calendars("family plan", ask);
    await appsApi.addressBooks("family plan", ask);
    await appsApi.checkUpdates();
    expect(sent).toEqual([
      ["POST", "/api/w/casa/apps/family%20plan/calendars", ask],
      ["POST", "/api/w/casa/apps/family%20plan/address-books", ask],
      ["POST", "/api/w/casa/apps/template-check", {}]
    ]);
  });
});

describe("an Address books part's ask through its screen", () => {
  it("gets nothing when it's refused, and the frame says the refusal", async () => {
    const said = [];
    const refusal = Object.assign(new Error("An address books part lists, links, unlinks or syncs address books."), { status: 400 });
    const api = { addressBooks: async () => Promise.reject(refusal) };
    const runtime = createScreenRuntime({ slug: "family", version: "live", tables: [], screen: { content: [] }, screenKey: "contacts", params: {}, onEffects: () => {}, onError: (error) => said.push(error.message), api });
    expect(await runtime.addressBooks("content/2", "delete")).toBe(null);
    expect(said).toEqual(["An address books part lists, links, unlinks or syncs address books."]);
  });
});

describe("a layer part's loading rows", () => {
  const css = stylesOf("components/apps/layerPart.css");
  const px = (value) => Number.parseFloat(String(value));

  it("make the account's line as high as the account line they stand for: its padding, its address's line and its rule", () => {
    const account = rule(css, ".app-layer__account");
    const [vertical] = account.padding.split(/\s+/u);
    const height = 2 * px(vertical) + px(rule(css, ".app-layer__address")["line-height"]) + px(account["border-bottom"]);
    expect([rule(css, ".app-layer__placeholder")["box-sizing"], rule(css, ".app-layer__placeholder--account").height]).toEqual(["border-box", `${height}px`]);
  });

  it("make a one-line row and a two-line row as high as the rows they stand for", () => {
    expect([
      rule(css, ".app-layer__placeholder.app-layer__row--one").height,
      rule(css, ".app-layer__placeholder.app-layer__row--two").height
    ]).toEqual([rule(css, ".app-layer__row")["min-height"], rule(css, ".app-layer__row--two")["min-height"]]);
  });
});
