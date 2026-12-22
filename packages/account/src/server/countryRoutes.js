import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";
import { AccountError } from "./accountError.js";

/**
 * The person's own country's routes, in no home: `GET /api/account/country` answers `{ country }` (null until they
 * say), `PUT` with `{ country }` sets or changes it. Both act for the signed-in person alone: no id is read from the
 * request. JSKIT refuses a signed-out request first; a code that isn't a country is refused in words (400).
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {{ countries: import("./types.js").PersonCountries }} dependencies
 */
export function registerCountryRoutes(http, { countries }) {
  const signedIn = Object.freeze({ auth: "required", visibility: checkRouteVisibility("user") });

  http.router.register("GET", "/api/account/country", signedIn, async (request, reply) => {
    reply.send(await countries.country(await request.callOptions()));
  });

  http.router.register("PUT", "/api/account/country", signedIn, async (request, reply) => {
    try {
      reply.send(await countries.saveCountry(request.body?.country, await request.callOptions()));
    } catch (error) {
      if (!(error instanceof AccountError)) throw error;
      reply.code(error.statusCode).send({ error: error.message, code: error.code, params: error.params ?? {} });
    }
  });
}
