import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";
import { mayChangeTone } from "../shared/tones.js";

/**
 * The home's tone (D-276), for people in the home: anyone in it reads it, with whether they may change it; only its
 * owners change it. JSKIT checks membership first, so another home's slug is refused as any home the person isn't in.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {{ tones: ReturnType<typeof import("./homeTones.js").createHomeTones> }} dependencies
 */
export function registerHomeToneRoutes(http, { tones }) {
  const home = Object.freeze({ auth: "required", contextPolicy: "required", visibility: checkRouteVisibility("workspace_user") });
  const path = "/api/w/:workspaceSlug/home-tone";

  /** The route's answer, or its refusal in words, with its code. */
  function answered(work) {
    return async (request, reply) => {
      try {
        reply.send(await work(request));
      } catch (error) {
        if (!(error instanceof AppError) || !error.code) throw error;
        reply.code(error.statusCode).send({ error: error.message, code: error.code, params: error.params });
      }
    };
  }

  http.router.register("GET", path, home, answered(async (request) => ({
    tone: await tones.homeTone(await request.callOptions()),
    canChange: mayChangeTone(request)
  })));

  http.router.register("PATCH", path, home, answered(async (request) => tones.changeHomeTone(request.body?.tone, await request.callOptions())));
}
