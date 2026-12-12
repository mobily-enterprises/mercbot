import { beforeEach, describe, expect, it, vi } from "vitest";

// Connect apps reads the release's catalogue once a page, by the version the home's state names (pluginsApi.js), and
// again only when a new release names another version, or after a read of it failed: a failed read is never kept as
// the catalogue. The server is a stand-in answering the home's state (naming `world.version`) and each catalogue,
// noting each request; `world.failCatalogue` makes the next catalogue read answer 500.
const world = vi.hoisted(() => ({ sent: [], version: "", failCatalogue: 0 }));
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: async (path) => {
      world.sent.push(`GET ${path}`);
      if (path === "/api/w/rossi/plugins?state=1") return { plugins: [], catalogue: world.version };
      if (path.startsWith("/api/plugins/catalogue?v=")) {
        if (world.failCatalogue > 0) {
          world.failCatalogue -= 1;
          throw Object.assign(new Error("Request failed with status 500."), { status: 500 });
        }
        return { plugins: [{ id: "gmail", name: `Gmail (${path.split("=")[1]})` }] };
      }
      throw new Error(`The stand-in server has no GET ${path}`);
    }
  }
}));
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { pluginsApi } = await import("../../src/components/mercbot/pluginsApi.js");

beforeEach(() => {
  setCurrentHome("rossi");
  world.sent = [];
  world.failCatalogue = 0;
});

describe("the release's catalogue", () => {
  it("is read again when the home's state names a new release", async () => {
    world.version = "release-1";
    await pluginsApi.list();
    world.version = "release-2";
    const after = await pluginsApi.list();
    expect([world.sent, after.plugins.map((plugin) => plugin.name)]).toEqual([[
      "GET /api/w/rossi/plugins?state=1",
      "GET /api/plugins/catalogue?v=release-1",
      "GET /api/w/rossi/plugins?state=1",
      "GET /api/plugins/catalogue?v=release-2"
    ], ["Gmail (release-2)"]]);
  });

  it("is read again on the next open after a read of it failed", async () => {
    world.version = "release-3";
    world.failCatalogue = 1;
    const failed = await pluginsApi.list().catch((error) => error.status);
    const after = await pluginsApi.list();
    expect([failed, world.sent, after.plugins.map((plugin) => plugin.name)]).toEqual([500, [
      "GET /api/w/rossi/plugins?state=1",
      "GET /api/plugins/catalogue?v=release-3",
      "GET /api/w/rossi/plugins?state=1",
      "GET /api/plugins/catalogue?v=release-3"
    ], ["Gmail (release-3)"]]);
  });
});
