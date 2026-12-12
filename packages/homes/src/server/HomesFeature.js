import { defineFeature } from "@jskit-ai/kernel/server/features";
import { firstHomeName } from "./firstHomeName.js";

// Homes (D-36), on JSKIT workspaces. A person makes their first home themself (D-295: config/public.js
// turns JSKIT's personal workspace off); the name JSKIT would give a personal workspace is still
// Mercbot's, should a copy built on Mercbot turn it back on. Telling a home's people when its people
// change is HomeChangesFeature's, as it reads memberships.
const HomesFeature = defineFeature({
  id: "mercbot.homes",
  domain: "homes",
  provides: {
    personalWorkspaceName: "workspaces.personal-workspace-name"
  },
  async setup() {
    return {
      personalWorkspaceName: firstHomeName
    };
  }
});

export { HomesFeature };
