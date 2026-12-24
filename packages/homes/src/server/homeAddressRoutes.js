import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";

/**
 * Whether a new home's address is free (D-295), for anyone signed in, in no home: read as JSKIT reads it when it makes a
 * home (`listSlugsIn`, a deleted home's address included), since JSKIT gives a requested address that is taken "-2"
 * without saying so. JSKIT refuses a signed-out request first. One client address asks at most 30 times a minute, so it
 * can't list which homes exist by asking address after address.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {{ workspaceRecords: { listSlugsIn: (slugs: string[], options?: object) => Promise<Set<string>> } }} dependencies
 */
export function registerHomeAddressRoutes(http, { workspaceRecords }) {
  const signedIn = Object.freeze({ auth: "required", visibility: checkRouteVisibility("user"), rateLimit: { max: 30, timeWindow: "1 minute" } });
  http.router.register("GET", "/api/home-addresses/:slug", signedIn, async (request, reply) => {
    const slug = String(request.params.slug || "").trim().toLowerCase();
    const taken = await workspaceRecords.listSlugsIn([slug], {});
    reply.send({ slug, free: !taken.has(slug) });
  });
}
