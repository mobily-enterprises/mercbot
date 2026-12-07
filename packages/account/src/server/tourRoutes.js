import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";

/**
 * The apps tour's routes (D-278), the signed-in person's own, in no home: which tour to show now, and that they've seen
 * or skipped it. JSKIT refuses a signed-out request first.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {{ tours: ReturnType<typeof import("./tours.js").createTours> }} dependencies
 */
export function registerTourRoutes(http, { tours }) {
  const signedIn = Object.freeze({ auth: "required", visibility: checkRouteVisibility("user") });

  http.router.register("GET", "/api/tours/apps", signedIn, async (request, reply) => {
    reply.send(await tours.appsTour(await request.callOptions()));
  });

  http.router.register("POST", "/api/tours/apps/seen", signedIn, async (request, reply) => {
    reply.send(await tours.appsTourSeen(await request.callOptions()));
  });
}
