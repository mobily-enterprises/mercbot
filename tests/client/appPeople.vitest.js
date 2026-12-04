import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Who the person is at an app connected with the home's credentials (D-93), as Connect apps shows it: while it's read,
// the place holds the shape of its line; read, it says who they are; refused, it says the server's own sentence, and on
// a failure on the way Mercbot's, each with Try again in place of the line that never came. The app's routes are
// stand-ins: `answer` is what reading who the person is gives (a promise), `refusal` what it throws.
const read = vi.hoisted(() => ({ answer: null, refusal: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    appPerson: () => (read.refusal ? Promise.reject(read.refusal) : read.answer),
    appPeople: async () => ({ people: [] })
  }
}));
const { default: MercbotAppPeople } = await import("../../src/components/mercbot/MercbotAppPeople.vue");

const PLUGIN = { id: "p1", name: "Basecamp" };
const PROPS = { plugin: PLUGIN, account: { id: "a1", label: "Work" } };
/** The section once it has read who the person is: `answer` is what that read gives, `refusal` what it throws. */
async function shown({ answer = new Promise(() => {}), refusal = null } = {}) {
  Object.assign(read, { answer, refusal });
  return rendered(MercbotAppPeople, PROPS, (section) => section.load().catch(() => {}));
}

describe("who you are in a connected app", () => {
  it("holds the line's shape while it's read, saying nothing yet", async () => {
    Object.assign(read, { answer: new Promise(() => {}), refusal: null });
    const { html, text } = await rendered(MercbotAppPeople, PROPS);
    expect(html).toContain("v-skeleton-loader");
    expect(text).toBe("Who you are in Basecamp");
  });

  it("says the server's refusal, with Try again, in place of the line", async () => {
    const { text } = await shown({ refusal: Object.assign(new Error("Basecamp refused the home's credentials. Connect it again in Connect apps."), { status: 409, code: "integrations_credentials_refused" }) });
    expect(text).toBe("Who you are in Basecamp Basecamp refused the home's credentials. Connect it again in Connect apps. Try again");
  });

  it("says it couldn't read who you are, with Try again, when the request failed on the way", async () => {
    const { text } = await shown({ refusal: Object.assign(new Error("Failed to fetch"), { status: 0 }) });
    expect(text).toBe("Who you are in Basecamp Couldn't read who you are in Basecamp. Try again");
  });
});
