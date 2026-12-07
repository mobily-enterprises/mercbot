import { defineFeature } from "@jskit-ai/kernel/server/features";
import { personTourResource } from "./tableResources.js";
import { registerTourRoutes } from "./tourRoutes.js";
import { createTours } from "./tours.js";

/** The tables the tours feature owns. */
export const TOURS_OWNS = Object.freeze([personTourResource]);

// The guided tours each person sees once (D-278): the apps tour, what's new for everyone there when it came, the welcome
// one for anyone after once their welcome chat is over, kept in PostgreSQL so it's seen once on any device, home or
// server. The welcome chat is the bots' (records.makers.welcomeOver).
const ToursFeature = defineFeature({
  id: "mercbot.account.tours",
  domain: "account",
  owns: TOURS_OWNS,
  systemScope: "see whether a person's welcome chat is over in any of their homes, before their apps tour",
  requires: {
    http: "runtime.http",
    records: "mercbot.bots.records"
  },
  provides: {
    tours: "mercbot.account.tours"
  },
  /**
   * @param {object} capabilities
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {{ makers: { welcomeOver: (userId: string, options: object) => Promise<boolean> } }} capabilities.records
   *   mercbot.bots.records
   * @param {{ personTours: import("@jskit-ai/resource-runtime/server/types").ResourceHandle }} capabilities.resources
   * @param {(reason: string) => object} capabilities.systemContext
   */
  setup({ http, records, resources, systemContext }) {
    const tours = createTours({ personTours: resources.personTours, welcomeOver: records.makers.welcomeOver, systemContext });
    registerTourRoutes(http, { tours });
    return { tours };
  }
});

export { ToursFeature };
