import { defineFeature } from "@jskit-ai/kernel/server/features";
import { registerCountryRoutes } from "./countryRoutes.js";
import { createPersonCountries } from "./personCountries.js";
import { personCountryResource } from "./tableResources.js";

/** The tables the country feature owns. */
export const COUNTRY_OWNS = Object.freeze([personCountryResource]);

// Each person's own country, which they set and change themselves (Your account, the start page, the question before
// the app): every bot leans local by it, reading it for its person each turn (`mercbot.account.countries` countryOf).
// A copy built on Mercbot may do more with a save (`mercbot.country-chosen`, types.js CountryChosen): its handlers run
// in the save's transaction.
const CountryFeature = defineFeature({
  id: "mercbot.account.country",
  domain: "account",
  owns: COUNTRY_OWNS,
  systemScope: "read the person a bot's turn is for's country, so the bot leans local",
  requires: {
    http: "runtime.http",
    events: "runtime.events"
  },
  optional: {
    countryChosen: "mercbot.country-chosen"
  },
  provides: {
    countries: "mercbot.account.countries"
  },
  /**
   * @param {object} capabilities
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEvents} capabilities.events
   * @param {ReadonlyArray<import("./types.js").CountryChosen> | null} capabilities.countryChosen a copy's handlers
   * @param {{ personCountries: import("@jskit-ai/resource-runtime/server/types").ResourceHandle }} capabilities.resources
   * @param {(reason: string) => object} capabilities.systemContext
   */
  setup({ http, events, countryChosen, resources, systemContext }) {
    const countries = createPersonCountries({
      personCountries: resources.personCountries,
      chosen: countryChosen ?? [],
      events,
      systemContext
    });
    registerCountryRoutes(http, { countries });
    return { countries };
  }
});

export { CountryFeature };
