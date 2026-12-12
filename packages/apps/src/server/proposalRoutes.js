import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";
import { handle } from "./registerRoutes.js";

/**
 * Proposing an app to BotApps (D-300), owners and admins only: what it would send (`propose/preview`, sending nothing),
 * and sending it with what it does or what changed (`propose`, body `{ description }`), which answers `{ url, number }`.
 * The proposer is the person signed in, from their home: its name and their email go with it, nothing of anyone else.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {object} capabilities
 * @param {import("./types.js").Apps} capabilities.appsRuntime
 */
export function registerProposalRoutes(http, { appsRuntime }) {
  const router = http.router;
  const base = "/api/w/:workspaceSlug/apps";
  const home = Object.freeze({ auth: "required", contextPolicy: "required", visibility: checkRouteVisibility("workspace_user") });
  // Sending runs the app's scripts' tests first, as publishing does (D-175), and files something on GitHub: one client
  // sends at most 3 a minute.
  const sending = Object.freeze({ ...home, rateLimit: { max: 3, timeWindow: "1 minute" } });
  // The export reads the app's whole design: one client reads it at most 20 times a minute.
  const previewing = Object.freeze({ ...home, rateLimit: { max: 20, timeWindow: "1 minute" } });
  router.register("GET", `${base}/:slug/propose/preview`, previewing, handle((request, ctx) => appsRuntime.proposalPreview(ctx, request.params.slug)));
  router.register("POST", `${base}/:slug/propose`, sending, handle((request, ctx) => {
    const proposer = { ...ctx, homeName: request.workspace?.name ?? "", email: request.user?.email ?? "" };
    return appsRuntime.proposeApp(proposer, request.params.slug, request.body?.description);
  }));
}
