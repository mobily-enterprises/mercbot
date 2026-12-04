import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Settings → Mercbot account offers Link only to whoever runs this copy, as the server says (canLink): anyone else reads
// who can, and gets no form the server would refuse. The link route is a stand-in.
const hub = vi.hoisted(() => ({ canLink: true }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  bridgeApi: { status: async () => ({ hubUrl: "https://hub.example", linked: false, pending: false, canLink: hub.canLink }) }
}));
const { default: MercbotSettingsLink } = await import("../../src/components/mercbot/MercbotSettingsLink.vue");

/** The section's HTML once its status was read, the server saying whether this person may link (`canLink`). */
async function linkSection(canLink) {
  hub.canLink = canLink;
  return (await rendered(MercbotSettingsLink, {}, (setup) => setup.load())).html;
}

describe("linking this copy to a hub", () => {
  it("is offered to whoever runs this copy, and anyone else is told who can", async () => {
    const runner = await linkSection(true);
    expect(runner).toContain("Name for this copy");
    expect(runner).not.toContain("Whoever runs this copy can link it.");
    const other = await linkSection(false);
    expect(other).not.toContain("Name for this copy");
    expect(other).toContain("Whoever runs this copy can link it.");
  });
});
