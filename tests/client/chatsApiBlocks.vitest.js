import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// Blocking a person (D-227) from the page: chatsApi asks for the list, a block and an unblock at the routes the bots'
// package registers for them (packages/bots/src/server/registerRoutes.js), by their method and address, with the
// person's id where the route's handler reads it. The HTTP client is a stand-in that keeps each request; the routes are
// read from where the server registers them, so a path or a param renamed on either side is a request no route answers.
const sent = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: async (url, options = {}) => {
      sent.push({ method: options.method ?? "GET", url, body: options.body });
      return {};
    }
  }
}));
const { chatsApi } = await import("../../src/components/mercbot/chatsApi.js");

const SOURCE = readFileSync(new URL("../../packages/bots/src/server/registerRoutes.js", import.meta.url), "utf8");
const HOME = /const home = "([^"]+)";/u.exec(SOURCE)?.[1];
/** Each route registered under a home's /blocks: its method, its address and the params its handler reads. */
const BLOCK_ROUTES = [...SOURCE.matchAll(/router\.register\("(\w+)", `\$\{home\}(\/blocks[^`]*)`[\s\S]*?(?=router\.register|$)/gu)]
  .map(([registered, method, path]) => ({ method, path: `${HOME}${path}`, reads: [...registered.matchAll(/request\.params\.(\w+)/gu)].map(([, name]) => name) }));

/**
 * The registered route a request reaches: "METHOD address", and what its handler reads from the request's address
 * (param: value); null when no route answers it.
 */
function routeOf({ method, url }) {
  for (const route of BLOCK_ROUTES) {
    const pattern = new RegExp(`^${route.path.replace(/:(\w+)/gu, "(?<$1>[^/]+)")}$`, "u");
    const params = pattern.exec(url)?.groups;
    if (route.method === method && params) return { route: `${route.method} ${route.path}`, read: Object.fromEntries(route.reads.map((name) => [name, params[name]])) };
  }
  return null;
}

beforeEach(() => {
  setCurrentHome("rossi");
  sent.length = 0;
});

describe("blocking a person from the page", () => {
  it("blocks them with PUT at their address under the home's blocks, which the block route reads their id from", async () => {
    await chatsApi.block("7");
    expect(sent).toEqual([{ method: "PUT", url: "/api/w/rossi/blocks/7", body: undefined }]);
    expect(routeOf(sent[0])).toEqual({ route: "PUT /api/w/:workspaceSlug/blocks/:userId", read: { userId: "7" } });
  });

  it("unblocks them with DELETE at their address under the home's blocks, which the unblock route reads their id from", async () => {
    await chatsApi.unblock("7");
    expect(sent).toEqual([{ method: "DELETE", url: "/api/w/rossi/blocks/7", body: undefined }]);
    expect(routeOf(sent[0])).toEqual({ route: "DELETE /api/w/:workspaceSlug/blocks/:userId", read: { userId: "7" } });
  });

  it("reads the people blocked with GET at the home's blocks, the route that lists them", async () => {
    await chatsApi.blocked();
    expect(sent).toEqual([{ method: "GET", url: "/api/w/rossi/blocks", body: undefined }]);
    expect(routeOf(sent[0])).toEqual({ route: "GET /api/w/:workspaceSlug/blocks", read: {} });
  });
});
