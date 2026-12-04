import { openEventStream } from "@jskit-ai/http-web/client";

// A server stream a page follows: JSKIT's openEventStream (a fresh sign-in ticket each connection, inside an app as on
// the web, and a dropped stream opened again by itself), its handlers given by event type and released with it.

/**
 * Opens `path`'s stream with `handlers` by event type ("open" heard on every connection, a reconnection too). Answers
 * its `close`, which releases every handler.
 * @param {string} path a server path
 * @param {Record<string, (event: MessageEvent) => unknown>} handlers
 */
export function openStream(path, handlers) {
  const stream = openEventStream(path);
  const stops = Object.entries(handlers).map(([type, handler]) => stream.on(type, handler));
  return Object.freeze({
    close() {
      for (const stop of stops) stop();
      stream.close();
    }
  });
}
