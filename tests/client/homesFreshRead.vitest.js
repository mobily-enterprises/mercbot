import { describe, expect, it, vi } from "vitest";

// The person's homes (homesApi.js useHomes): read once and shared, and read again when `fresh` asks, as making a home or
// accepting an invitation does. A read asked fresh while an older one is on its way is a read of its own, and the list
// is the newest read's whichever answers last. The homes route is a stand-in answering when the test says.
const reads = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: (url) => {
      if (url !== "/api/workspaces") throw new Error(`Not a stand-in route: ${url}`);
      return new Promise((resolve) => reads.push((slugs) => resolve({ data: slugs.map((slug, at) => ({ id: String(at + 1), attributes: { slug, name: slug, roleSid: "owner" } })) })));
    }
  }
}));
const { useHomes } = await import("../../src/components/mercbot/homesApi.js");

describe("the person's homes", () => {
  it("are read again when asked fresh while an older read is on its way, the newest read's list kept", async () => {
    const { homes, load } = useHomes();
    const first = load();
    const fresh = load({ fresh: true });
    reads.at(-1)(["casa", "tom"]);
    reads[0](["casa"]);
    const answers = await Promise.all([first, fresh]);
    expect([reads.length, homes.value.map((home) => home.slug), answers[1].map((home) => home.slug)]).toEqual([2, ["casa", "tom"], ["casa", "tom"]]);
  });
});
