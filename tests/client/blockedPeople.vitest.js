import { describe, expect, it, vi } from "vitest";
import { PLACE_ALERT, rendered } from "./ssrRendered.js";

// Settings → General's Blocked people (D-227): only in a home with other people in it, or with someone blocked, since a
// home of one person (any copy of Mercbot on its own) has no one to block; there it lists the people blocked, each with
// Unblock, or says how to block someone. The home's answer is a stand-in.
const blocked = vi.fn();
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { blocked: () => blocked() } }));
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ unblock: async () => {} }) }));
const { default: MercbotBlockedPeople } = await import("../../src/components/mercbot/MercbotBlockedPeople.vue");

const read = async (answer) => {
  blocked.mockResolvedValueOnce(answer);
  return (await rendered(MercbotBlockedPeople, {}, (setup) => setup.load())).text;
};

describe("Settings' Blocked people", () => {
  it("isn't there in a home of one person", async () => {
    expect(await read({ blocked: [], people: [], others: false })).toBe("");
  });

  // Nothing while it's read, so a home of one person never sees a section appear and go; never a "Loading…" row.
  it("draws nothing until its list is read", async () => {
    const { html } = await rendered(MercbotBlockedPeople);
    expect(html).toBe("<!---->");
  });

  it("says how to block someone in a home with others, and lists whom the person blocked", async () => {
    expect(await read({ blocked: [], people: [], others: true })).toBe(
      "Blocked people You haven't blocked anyone. Block someone from their card: their messages are hidden from you and they can't message you directly."
    );
    expect(await read({ blocked: ["2"], people: [{ id: "2", name: "Ben" }], others: true })).toBe("Blocked people Ben Unblock");
  });

  // A read that didn't answer can't tell a home of one from one with others: it says so where the section goes, in the
  // server's words when it refused, with Try again, and tells the shell nothing more (Review pass, 2026-12-11).
  it("says the read didn't work in place, in the server's words, with Try again", async () => {
    const failures = [];
    blocked.mockRejectedValueOnce(Object.assign(new Error("Only people in this home can see that."), { status: 403 }));
    const { html, text } = await rendered(MercbotBlockedPeople, { onFailure: (error) => failures.push(error) }, (setup) => setup.load());
    expect(html).toMatch(PLACE_ALERT);
    expect([text, failures]).toEqual(["Blocked people Only people in this home can see that. Try again", []]);
  });

  it("says Mercbot's own words when the read failed on the way, and lists the blocked once Try again answers", async () => {
    blocked.mockRejectedValueOnce(Object.assign(new TypeError("Failed to fetch"), { status: 0 }));
    const failed = await rendered(MercbotBlockedPeople, {}, (setup) => setup.load());
    expect(failed.text).toBe("Blocked people Blocked people didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again");
    blocked.mockRejectedValueOnce(Object.assign(new TypeError("Failed to fetch"), { status: 0 }));
    blocked.mockResolvedValueOnce({ blocked: ["2"], people: [{ id: "2", name: "Ben" }], others: true });
    const retried = await rendered(MercbotBlockedPeople, {}, async (setup) => {
      await setup.load();
      await setup.load();
    });
    expect(retried.text).toBe("Blocked people Ben Unblock");
  });
});
