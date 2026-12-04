// A stand-in for the browser's EventSource, for the client tests of a page's news: each stream opened is kept in
// `FakeEvents.opened`, and `send(type, data)` delivers an event of `type` to its listener, as the server's would, with
// what that listener answers. A test stubs it in (vi.stubGlobal("EventSource", FakeEvents)) and empties `opened` itself.
export class FakeEvents {
  static opened = [];

  constructor(url) {
    this.url = url;
    this.handlers = new Map();
    FakeEvents.opened.push(this);
  }

  addEventListener(type, handler) {
    this.handlers.set(type, handler);
  }

  removeEventListener(type, handler) {
    if (this.handlers.get(type) === handler) this.handlers.delete(type);
  }

  close() {}

  send(type, data) {
    return this.handlers.get(type)({ data: JSON.stringify(data) });
  }
}

/**
 * Waits for the streams a page just asked for to open: a stream (JSKIT's openEventStream) opens once its ticket is
 * answered, a few promises later (tests/client/streamTickets.js answers none at once).
 */
export async function streamsOpened() {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}
