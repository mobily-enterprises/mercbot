/**
 * The health check, which says only that the server is up: a host asks it every few seconds to know whether to send
 * the server work. Its requests are logged at warn, so the request log keeps only a failing one: logged at info, each
 * check's two lines ("incoming request", "request completed") would fill most of the log and push out everything else
 * a host keeps.
 * @param {import("fastify").FastifyInstance} app
 */
export function registerHealth(app) {
  app.get("/api/health", { logLevel: "warn" }, async () => ({
    ok: true,
    app: "account-app"
  }));
}
