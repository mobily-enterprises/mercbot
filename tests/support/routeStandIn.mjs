// A feature's routes without a server: registered on a stand-in of JSKIT's router, and each handler called with the
// request a test makes, as Fastify would call it, its answer kept.

/**
 * The routes `register` adds to the stand-in router it is handed (as `{ router }`), by "METHOD path": each route's
 * options (`meta`) and handler.
 * @param {(http: { router: { register: Function } }) => void} register
 * @returns {Map<string, { meta: object, handler: Function }>}
 */
export function registeredRoutes(register) {
  const routes = new Map();
  register({ router: { register: (method, path, meta, handler) => routes.set(`${method} ${path}`, { meta, handler }) } });
  return routes;
}

/**
 * Calls a route's `handler` with `request` and a reply that keeps what it was told: `{ status, headers, body }`, each
 * only once the handler set it (code(), header() and send()). With `status`, the answer's status is that until the handler sets its own, as
 * Fastify's reply starts at 200.
 * @param {Function} handler
 * @param {object} request
 * @param {{ status?: number }} [options]
 */
export async function callRoute(handler, request, options = {}) {
  const answer = options.status === undefined ? {} : { status: options.status };
  const reply = {
    code(status) {
      answer.status = status;
      return reply;
    },
    send(sent) {
      answer.body = sent;
      return reply;
    },
    header(name, value) {
      (answer.headers ||= {})[name] = value;
      return reply;
    }
  };
  await handler(request, reply);
  return answer;
}
