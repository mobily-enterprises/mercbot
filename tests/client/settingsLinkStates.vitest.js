import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { childrenIn, elements, rendered, textOf } from "./ssrRendered.js";

// Settings → Mercbot account (D-31) as it loads and fails: while the copy's link is read, the section holds the shape of
// its card; a read that failed says so in its place, with Try again, never a blank section; and a Link or Unlink the
// server refused says its own sentence, one that failed on the way Mercbot's. The link routes are stand-ins: `status`
// is what reading the link gives (a promise), `refusal` what Link and Unlink throw.
const hub = vi.hoisted(() => ({ status: null, refusal: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  bridgeApi: {
    status: () => hub.status,
    link: async () => { throw hub.refusal; },
    unlink: async () => { throw hub.refusal; }
  }
}));
const { default: MercbotSettingsLink } = await import("../../src/components/mercbot/MercbotSettingsLink.vue");

const STATUS = { linked: true, canUnlink: true, name: "Rossi home", hubUrl: "https://hub.example" };
async function shown(status) {
  hub.status = status;
  return (await rendered(MercbotSettingsLink, { onFailure: () => {} }, (setup) => setup.load())).html;
}

describe("Settings → Mercbot account, loading and failing", () => {
  it("holds the shape of its card while the link is read", async () => {
    hub.status = new Promise(() => {});
    const { html } = await rendered(MercbotSettingsLink);
    // The card, said to be loading, holds one placeholder in its shape.
    expect(elements(html, /aria-busy/u)).toEqual([{ class: "mb-set-card", "aria-busy": "true", "aria-label": "Loading this copy's link" }]);
    expect(childrenIn(html, /aria-busy="true"/u)).toHaveLength(1);
    expect(textOf(html)).toBe("This copy of Mercbot");
  });

  it("says the link couldn't be read, with Try again, in the section's place", async () => {
    const html = await shown(Promise.reject(Object.assign(new Error("Request failed with status 503."), { status: 503 })));
    expect(html).toMatch(/<div class="v-alert[^"]*v-alert--density-compact[^"]*v-alert--variant-tonal[^"]*"[^>]*role="alert"/u);
    expect(textOf(html)).toBe("This copy of Mercbot This copy's link couldn't be read. Something went wrong on Mercbot's side. Try again. Try again");
  });

  it("says the server's refusal of reading the link in the section's place, and nothing for the shell to say", async () => {
    hub.status = Promise.reject(Object.assign(new Error("Only people in this home can see how this copy is linked."), { status: 403, code: "bridge_link_forbidden" }));
    const failures = [];
    const { html } = await rendered(MercbotSettingsLink, { onFailure: (error) => failures.push(error) }, (setup) => setup.load());
    expect([textOf(html), failures]).toEqual(["This copy of Mercbot Only people in this home can see how this copy is linked. Try again", []]);
  });

  it("says the server's refusal of an Unlink", async () => {
    hub.status = Promise.resolve(STATUS);
    hub.refusal = Object.assign(new Error("Only the person who linked this copy, or an owner or admin of their home, can unlink it."), { status: 403, code: "bridge_unlink_forbidden" });
    const page = bareMount(MercbotSettingsLink);
    await nextTurn();
    await page.setup.unlink();
    expect(page.setup.problem).toBe("Only the person who linked this copy, or an owner or admin of their home, can unlink it.");
    page.unmount();
  });

  it("says a Link didn't start when it failed on the way", async () => {
    hub.status = Promise.resolve({ linked: false, canLink: true, hubUrl: "https://hub.example" });
    hub.refusal = Object.assign(new Error("Failed to fetch"), { status: 0 });
    vi.stubGlobal("window", { open: () => ({ close() {} }) });
    const page = bareMount(MercbotSettingsLink);
    await nextTurn();
    await page.setup.link();
    expect(page.setup.problem).toBe("The link didn't start. Couldn't reach Mercbot. Check your connection and try again.");
    page.unmount();
  });
});
