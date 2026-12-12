import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { promiseSteps } from "./settle.js";

// An app whose template needs AI, without it switched on (AppNeedsAi.vue, D-136): an owner or admin switches it on
// here, the app's connected access gaining "ai" once, and anyone else is told who can and has no button. The server is a
// stand-in keeping what each switch sent and answering as the test says.
const sent = vi.hoisted(() => ({ calls: [], answer: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    allowConnected: (slug, allowed) => {
      sent.calls.push([slug, allowed]);
      return sent.answer();
    }
  }
}));
const { default: AppNeedsAi } = await import("../../src/components/apps/AppNeedsAi.vue");

async function draw({ canManage = true, connectedAccess = ["9", "ai"], answer = async () => ({}), drive } = {}) {
  sent.calls = [];
  sent.answer = answer;
  const emitted = [];
  const loaded = { canManage, app: { name: "Pantry", connectedAccess } };
  const page = await renderedWithPresses(AppNeedsAi, { slug: "pantry", loaded, onSwitched: () => emitted.push(["switched"]), onFailed: (error) => emitted.push(["failed", error.message]) }, { drive });
  return { emitted, ...page };
}

describe("an app that needs AI, for an owner or admin", () => {
  it("says AI isn't on yet and offers to switch it on", async () => {
    expect((await draw()).text).toBe("Pantry uses AI for its work, and AI isn't switched on for it yet. Switch on AI");
  });

  it("Switch on AI sends the app's connected access with AI in it once", async () => {
    const { drawn } = await draw();
    await pressOf(drawn, "MercbotPill", "Switch on AI")();
    expect(sent.calls).toEqual([["pantry", ["9", "ai"]]]);
  });

  it("Switch on AI adds AI to the app's connected access", async () => {
    const { drawn } = await draw({ connectedAccess: ["9"] });
    await pressOf(drawn, "MercbotPill", "Switch on AI")();
    expect(sent.calls).toEqual([["pantry", ["9", "ai"]]]);
  });

  it("says it is switching on while the server hasn't answered", async () => {
    const { text } = await draw({ answer: () => new Promise(() => {}), drive: (setup) => void setup.switchOn() });
    expect(text).toBe("Pantry uses AI for its work, and AI isn't switched on for it yet. Switching on…");
  });

  it("says it switched once the server answered", async () => {
    const { drawn, emitted } = await draw();
    await pressOf(drawn, "MercbotPill", "Switch on AI")();
    await promiseSteps();
    expect(emitted).toEqual([["switched"]]);
  });

  it("a refusal is said as the page says a failure", async () => {
    const { drawn, emitted } = await draw({ answer: async () => Promise.reject(new Error("Only an owner or admin can change this.")) });
    await pressOf(drawn, "MercbotPill", "Switch on AI")();
    await promiseSteps();
    expect(emitted).toEqual([["failed", "Only an owner or admin can change this."]]);
  });
});

describe("an app that needs AI, for a member", () => {
  it("says who can switch it on, and offers no button", async () => {
    const { text, drawn } = await draw({ canManage: false });
    expect([text, drawn.filter((each) => each.name === "MercbotPill")]).toEqual(["Pantry uses AI for its work, and AI isn't switched on for it yet: an owner or admin of this home can switch it on.", []]);
  });
});
