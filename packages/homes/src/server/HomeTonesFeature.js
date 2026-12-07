import { defineFeature } from "@jskit-ai/kernel/server/features";
import { createHomeTones } from "./homeTones.js";
import { registerHomeToneRoutes } from "./homeToneRoutes.js";
import { homeToneResource } from "./tableResources.js";

/** The tables the home's tone owns. */
export const HOME_TONES_OWNS = Object.freeze([homeToneResource]);

// A home's tone (D-276): how its bots sound in chats, chosen by its owners, read by every bot's turn (its state note) and
// set from the welcome chat and Settings. Its own feature, apart from HomesFeature, which JSKIT's workspaces take their
// first home's name from before any table is owned.
const HomeTonesFeature = defineFeature({
  id: "mercbot.homes.tones",
  domain: "homes",
  owns: HOME_TONES_OWNS,
  requires: {
    http: "runtime.http"
  },
  provides: {
    tones: "mercbot.homes.tones"
  },
  /**
   * @param {object} capabilities
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {{ homeTones: import("@jskit-ai/resource-runtime/server/types").ResourceHandle }} capabilities.resources
   */
  setup({ http, resources }) {
    const tones = createHomeTones({ homeTones: resources.homeTones });
    registerHomeToneRoutes(http, { tones });
    return { tones };
  }
});

export { HomeTonesFeature };
