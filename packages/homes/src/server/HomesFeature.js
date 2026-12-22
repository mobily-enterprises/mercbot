import { defineFeature } from "@jskit-ai/kernel/server/features";
import { firstHomeName } from "./firstHomeName.js";
import { createHomeCreated } from "./homeCreated.js";

// Homes (D-36), on JSKIT workspaces. A person makes their first home themself (D-295: config/public.js
// turns JSKIT's personal workspace off); the name JSKIT would give a personal workspace is still
// Mercbot's, should a copy built on Mercbot turn it back on. Telling a home's people when its people
// change is HomeChangesFeature's, as it reads memberships. What a new home gets as it's made comes through
// `mercbot.home-created` (homeCreated.js), whose steps run in the making's transaction.
const HomesFeature = defineFeature({
  id: "mercbot.homes",
  domain: "homes",
  provides: {
    personalWorkspaceName: "workspaces.personal-workspace-name",
    participant: "workspaces.workspace-created-participant",
    homeCreated: "mercbot.home-created"
  },
  async setup() {
    const { participant, homeCreated } = createHomeCreated();
    return {
      personalWorkspaceName: firstHomeName,
      participant,
      homeCreated
    };
  }
});

export { HomesFeature };
