import { afterEach, describe, expect, it, vi } from "vitest";

// The template gallery (GET /api/templates) is read once for the parts of a page that ask for it in the same moment:
// Add bots opened on its ready-made sets has its picker (TemplateBrowser.vue) and the sets (MercbotTeamScreen.vue)
// both ask as they mount (Speed pass, M1-4). One asking after it answered reads it again, so nothing shown is older than
// its own read. The server is a stand-in that answers when the test says.
const world = vi.hoisted(() => ({ asked: [], answers: [] }));
vi.mock("@jskit-ai/http-runtime/client", async (original) => ({
  ...(await original()),
  createHttpClient: () => ({
    request: (url) => new Promise((resolve) => {
      world.asked.push(String(url));
      world.answers.push(resolve);
    })
  })
}));
const { templatesApi } = await import("../../src/components/templates/templatesApi.js");

afterEach(() => {
  world.asked = [];
  world.answers = [];
});

describe("the template gallery", () => {
  it("is read once for two parts asking in the same moment, and both get its answer", async () => {
    const picker = templatesApi.gallery();
    const sets = templatesApi.gallery();
    expect(world.asked).toEqual(["/api/templates"]);
    world.answers[0]({ templates: [{ slug: "chef" }], teams: [] });
    expect(await picker).toEqual({ templates: [{ slug: "chef" }], teams: [] });
    expect(await sets).toEqual({ templates: [{ slug: "chef" }], teams: [] });
  });

  it("is read again by a part asking after the read answered", async () => {
    const first = templatesApi.gallery();
    world.answers[0]({ templates: [], teams: [] });
    await first;
    const later = templatesApi.gallery();
    expect(world.asked).toEqual(["/api/templates", "/api/templates"]);
    world.answers[1]({ templates: [{ slug: "tutor" }], teams: [] });
    expect(await later).toEqual({ templates: [{ slug: "tutor" }], teams: [] });
  });
});
