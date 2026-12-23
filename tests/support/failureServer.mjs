import { Writable } from "node:stream";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import Fastify from "fastify";
import { registerFailureReferences } from "../../packages/account/src/server/failures.js";

/**
 * A server with failure references (failures.js, D-312), its error handler answering as JSKIT's does (an AppError as
 * itself, any other 5xx as "Internal server error.", a refusal with a status as itself; failureServer.integration.test.js
 * holds it to a real server's answers), and every line it logs, parsed.
 * @param {import("node:test").TestContext} context
 * @param {import("fastify").FastifyServerOptions} [options]
 */
export function failureServer(context, options = {}) {
  const lines = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(JSON.parse(chunk));
      done();
    }
  });
  const app = Fastify({ logger: { level: "info", stream }, ...options });
  context.after(() => app.close());
  registerFailureReferences(app);
  app.setErrorHandler((error, _request, reply) => {
    const status = error.status || 500;
    // A 5xx that isn't an AppError hides its words, keeping its code, which then gets a messageCode for the fixed words.
    const hidden = status >= 500 && !(error instanceof AppError);
    const code = error.code || (hidden ? "internal_server_error" : "request_failed");
    const messageFields = hidden && code !== "internal_server_error" ? { messageCode: "internal_server_error", messageParams: {} } : {};
    reply.code(status).send({ error: hidden ? "Internal server error." : error.message, code, params: {}, ...messageFields });
  });
  return { app, lines, failuresLogged: () => lines.filter((line) => line.msg === "Unexpected failure") };
}
