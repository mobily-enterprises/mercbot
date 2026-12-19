import { Writable } from "node:stream";
import Fastify from "fastify";
import { registerFailureReferences } from "../../packages/account/src/server/failures.js";

/**
 * A server with failure references (failures.js, D-312), its error handler answering as JSKIT's does (an unexpected
 * error as "Internal server error.", an error with a status as itself), and every line it logs, parsed.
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
    reply.code(status).send(error.status
      ? { error: error.message, code: error.code, params: {} }
      : { error: "Internal server error.", code: "internal_server_error", params: {} });
  });
  return { app, lines, failuresLogged: () => lines.filter((line) => line.msg === "Unexpected failure") };
}
