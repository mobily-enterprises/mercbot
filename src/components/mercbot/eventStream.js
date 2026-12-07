import { openEventStream } from "@jskit-ai/http-web/client";

// A server stream a page follows: JSKIT's openEventStream (a fresh sign-in ticket each connection, inside an app as on
// the web, and a dropped stream opened again by itself), its handlers given by event type and released with it.

/**
 * Opens `path`'s stream with `handlers` by event type ("open" heard on every connection, a reconnection too). Answers
 * its `close`, which releases every handler. `dropped`, when given, hears each connection fail or drop before JSKIT's
 * own reconnect does (a refused ticket's 401 included), so its page can say so and try again at once.
 * @param {string} path a server path
 * @param {Record<string, (event: MessageEvent) => unknown>} handlers
 * @param {{ dropped?: () => void }} [options]
 */
export function openStream(path, handlers, { dropped } = {}) {
  const stream = openEventStream(path, dropped ? {
    createEventSource: (url, init) => {
      // readable-check: allow no-raw-network - platform object: the browser's EventSource that JSKIT's openEventStream opens at its ticketed address; this only hears it drop first
      const source = new globalThis.EventSource(url, init);
      source.addEventListener("error", dropped);
      return source;
    }
  } : {});
  const stops = Object.entries(handlers).map(([type, handler]) => stream.on(type, handler));
  return Object.freeze({
    close() {
      for (const stop of stops) stop();
      stream.close();
    }
  });
}
