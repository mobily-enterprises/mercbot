import { defineFeature } from "@jskit-ai/kernel/server/features";
import { registerFailureRoutes } from "./failureRoutes.js";

// Unexpected failures (D-312): every server logs each under its reference (failures.js, registered on the server before
// any route), and so do browsers' own, which pages send (failureRoutes.js); each goes to `mercbot.failure-recorder` when a
// feature provides one: a copy built on Mercbot that keeps them its own way. Mercbot alone only logs them.
const FailuresFeature = defineFeature({
  id: "mercbot.account.failures",
  domain: "account",
  requires: {
    fastify: "runtime.fastify",
    http: "runtime.http"
  },
  optional: {
    failureRecorder: "mercbot.failure-recorder"
  },
  /**
   * @param {object} capabilities
   * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify & { failures?: { useRecorder: (recorder: object | null) => void } }} capabilities.fastify
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {import("./types.js").FailureRecorder | null} capabilities.failureRecorder a copy's own record of failures
   */
  setup({ fastify, http, failureRecorder }) {
    fastify.failures?.useRecorder(failureRecorder);
    if (fastify.failures) registerFailureRoutes(http, fastify.failures);
    return {};
  }
});

export { FailuresFeature };
