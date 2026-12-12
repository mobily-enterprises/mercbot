import { describe, expect, it } from "vitest";
import { helpGroups } from "../../src/components/help/helpGroups.js";
import index from "../../help/index.json";
import added from "../../help/extensions.json";

// The help centre's list as Mercbot ships it (HelpCentre.vue): Mercbot's own groups (help/index.json), and none a copy
// built on Mercbot adds (help/extensions.json is `{ "groups": [] }` here), so no Legal group.
describe("the help centre Mercbot ships", () => {
  it("lists Mercbot's own six groups, in their order, and no other", () => {
    expect(helpGroups(index, added).map((group) => group.name))
      .toEqual(["Introduction", "Getting started", "Everyday use", "Settings, safety and homes", "Mercbot Apps", "Support"]);
  });
});
